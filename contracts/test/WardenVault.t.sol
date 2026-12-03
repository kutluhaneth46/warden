// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {WardenUSD} from "../src/WardenUSD.sol";
import {WardenExchange} from "../src/WardenExchange.sol";
import {WardenVault} from "../src/WardenVault.sol";

contract WardenVaultTest is Test {
    WardenUSD wusd;
    WardenExchange ex;
    WardenVault vault;

    address owner = address(0xA11CE);
    address agent = address(0xB0B);
    address stranger = address(0xBAD);

    uint256 constant HBAR = 1e8; // tinybar

    function setUp() public {
        vm.warp(1_800_000_000);
        wusd = new WardenUSD();
        ex = new WardenExchange(wusd);
        wusd.setMinter(address(ex));
        vm.deal(address(this), 10_000 * HBAR);
        ex.addLiquidity{value: 5_000 * HBAR}();

        vault = new WardenVault(owner, agent, wusd);
        vm.deal(owner, 1_000 * HBAR);
        vm.prank(owner);
        vault.deposit{value: 500 * HBAR}();

        vm.startPrank(owner);
        vault.setVenueAllowed(address(ex), true);
        vault.setTokenAllowed(address(wusd), true);
        // per trade 20 HBAR, daily 50 HBAR, approval above 10 HBAR, no expiry, 1% slippage
        vault.setPolicy(uint128(20 * HBAR), uint128(50 * HBAR), uint128(10 * HBAR), 0, 100);
        vm.stopPrank();
    }

    function _req(uint8 side, uint256 amount) internal returns (uint8 outcome, uint8 reason, uint256 pid) {
        vm.prank(agent);
        return vault.requestTrade(address(ex), side, amount, keccak256("decision"));
    }

    function test_smallBuyExecutes() public {
        (uint8 o,,) = _req(vault.SIDE_BUY(), 5 * HBAR);
        assertEq(o, vault.OUTCOME_EXECUTED());
        assertGt(vault.wusdBalance(), 0);
        assertEq(vault.hbarBalance(), 495 * HBAR);
        assertEq(vault.dailyRemaining(), 45 * HBAR);
    }

    function test_largeBuyWaitsForOwner() public {
        (uint8 o,, uint256 pid) = _req(vault.SIDE_BUY(), 15 * HBAR);
        assertEq(o, vault.OUTCOME_PENDING());
        assertEq(pid, 1);
        assertEq(vault.hbarBalance(), 500 * HBAR);

        vm.prank(owner);
        (uint8 o2,) = vault.approveProposal(pid);
        assertEq(o2, vault.OUTCOME_EXECUTED());
        assertGt(vault.wusdBalance(), 0);
    }

    function test_ownerCanRejectProposal() public {
        (,, uint256 pid) = _req(vault.SIDE_BUY(), 15 * HBAR);
        vm.prank(owner);
        vault.rejectProposal(pid);
        (, , uint8 status,,,,) = vault.proposals(pid - 1);
        assertEq(status, 2);
        vm.prank(owner);
        vm.expectRevert(WardenVault.ProposalNotPending.selector);
        vault.approveProposal(pid);
    }

    function test_overPerTradeCapIsRejectedAndRecorded() public {
        (uint8 o, uint8 r,) = _req(vault.SIDE_BUY(), 25 * HBAR);
        assertEq(o, vault.OUTCOME_REJECTED());
        assertEq(r, vault.REASON_OVER_PER_TRADE_CAP());
        assertEq(vault.hbarBalance(), 500 * HBAR);
        assertEq(vault.rejectedTrades(), 1);
    }

    function test_dailyBudgetIsEnforced() public {
        _req(vault.SIDE_BUY(), 10 * HBAR);
        _req(vault.SIDE_BUY(), 10 * HBAR);
        _req(vault.SIDE_BUY(), 10 * HBAR);
        _req(vault.SIDE_BUY(), 10 * HBAR);
        _req(vault.SIDE_BUY(), 10 * HBAR);
        assertEq(vault.dailyRemaining(), 0);
        (uint8 o, uint8 r,) = _req(vault.SIDE_BUY(), 1 * HBAR);
        assertEq(o, vault.OUTCOME_REJECTED());
        assertEq(r, vault.REASON_OVER_DAILY_BUDGET());
        vm.warp(block.timestamp + 1 days + 1);
        (o,,) = _req(vault.SIDE_BUY(), 1 * HBAR);
        assertEq(o, vault.OUTCOME_EXECUTED());
    }

    function test_venueNotAllowed() public {
        WardenExchange other = new WardenExchange(wusd);
        vm.prank(agent);
        (uint8 o, uint8 r,) = vault.requestTrade(address(other), 0, 1 * HBAR, bytes32(0));
        assertEq(o, vault.OUTCOME_REJECTED());
        assertEq(r, vault.REASON_VENUE_NOT_ALLOWED());
    }

    function test_tokenNotAllowed() public {
        vm.prank(owner);
        vault.setTokenAllowed(address(wusd), false);
        (uint8 o, uint8 r,) = _req(vault.SIDE_BUY(), 1 * HBAR);
        assertEq(r, vault.REASON_TOKEN_NOT_ALLOWED());
        assertEq(o, vault.OUTCOME_REJECTED());
    }

    function test_pauseAndExpiry() public {
        vm.prank(owner);
        vault.setPaused(true);
        (, uint8 r,) = _req(vault.SIDE_BUY(), 1 * HBAR);
        assertEq(r, vault.REASON_PAUSED());
        vm.startPrank(owner);
        vault.setPaused(false);
        vault.setPolicy(uint128(20 * HBAR), uint128(50 * HBAR), 0, uint64(block.timestamp + 10), 100);
        vm.stopPrank();
        vm.warp(block.timestamp + 11);
        (, r,) = _req(vault.SIDE_BUY(), 1 * HBAR);
        assertEq(r, vault.REASON_EXPIRED());
    }

    function test_onlyAgentCanRequest() public {
        vm.prank(stranger);
        vm.expectRevert(WardenVault.NotAgent.selector);
        vault.requestTrade(address(ex), 0, 1 * HBAR, bytes32(0));
    }

    function test_onlyOwnerControls() public {
        vm.prank(agent);
        vm.expectRevert(WardenVault.NotOwner.selector);
        vault.setPaused(true);
        vm.prank(agent);
        vm.expectRevert(WardenVault.NotOwner.selector);
        vault.withdraw(1, 0);
    }

    function test_sellWusdForHbar() public {
        _req(vault.SIDE_BUY(), 10 * HBAR);
        uint256 w = vault.wusdBalance();
        uint256 h = vault.hbarBalance();
        (uint8 o,,) = _req(vault.SIDE_SELL(), w / 2);
        assertEq(o, vault.OUTCOME_EXECUTED());
        assertGt(vault.hbarBalance(), h);
        assertLt(vault.wusdBalance(), w);
    }

    function test_exchangeSpotPrice() public view {
        assertEq(ex.spotPriceWusdPerHbar(), 50_000);
    }

    function test_proposalExpires() public {
        (,, uint256 pid) = _req(vault.SIDE_BUY(), 15 * HBAR);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(owner);
        (uint8 o, uint8 r) = vault.approveProposal(pid);
        assertEq(o, vault.OUTCOME_REJECTED());
        assertEq(r, vault.REASON_EXPIRED());
    }
}
