// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {WardenUSD} from "../src/WardenUSD.sol";
import {WardenExchange} from "../src/WardenExchange.sol";
import {WardenVault} from "../src/WardenVault.sol";
import {OwnerActions} from "../src/OwnerActions.sol";

contract OwnerActionsTest is Test {
    WardenUSD wusd;
    WardenExchange ex;
    WardenVault vault;
    OwnerActions actions;

    uint256 ownerPk = 0xA11CE;
    address owner;
    address agent = address(0xB0B);
    address relayer = address(0xFEE);
    uint256 constant HBAR = 1e8;

    function setUp() public {
        vm.warp(1_800_000_000);
        owner = vm.addr(ownerPk);
        wusd = new WardenUSD();
        ex = new WardenExchange(wusd);
        wusd.setMinter(address(ex));
        vm.deal(address(this), 10_000 * HBAR);
        ex.addLiquidity{value: 5_000 * HBAR}();
        vault = new WardenVault(owner, agent, wusd);
        actions = new OwnerActions(vault);
        vm.prank(owner);
        vault.setOwnerDelegate(address(actions));
        vm.startPrank(owner);
        vault.setVenueAllowed(address(ex), true);
        vault.setTokenAllowed(address(wusd), true);
        vault.setPolicy(uint128(20 * HBAR), uint128(50 * HBAR), uint128(10 * HBAR), 0, 100);
        vm.stopPrank();
        pausedAction = actions.ACTION_SET_PAUSED();
        policyAction = actions.ACTION_SET_POLICY();
        approveAction = actions.ACTION_APPROVE_PROPOSAL();
        vm.deal(owner, 1_000 * HBAR);
        vm.prank(owner);
        vault.deposit{value: 500 * HBAR}();
    }

    uint8 pausedAction;
    uint8 policyAction;
    uint8 approveAction;

    function _sign(uint256 pk, uint8 action, bytes memory params, uint256 nonce, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = actions.hashAction(action, keccak256(params), nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_signedPauseByRelayer() public {
        bytes memory params = abi.encode(true);
        uint256 deadline = block.timestamp + 600;
        bytes memory sig = _sign(ownerPk, pausedAction, params, 1, deadline);
        vm.prank(relayer);
        actions.execute(pausedAction, params, 1, deadline, sig);
        (,,,,, bool paused) = vault.policy();
        assertTrue(paused);
    }

    function test_signedPolicyUpdate() public {
        bytes memory params = abi.encode(uint128(5 * HBAR), uint128(15 * HBAR), uint128(3 * HBAR), uint64(0), uint16(50));
        uint256 deadline = block.timestamp + 600;
        bytes memory sig = _sign(ownerPk, policyAction, params, 7, deadline);
        vm.prank(relayer);
        actions.execute(policyAction, params, 7, deadline, sig);
        (uint128 cap, uint128 daily, uint128 threshold,, uint16 slippage,) = vault.policy();
        assertEq(cap, 5 * HBAR);
        assertEq(daily, 15 * HBAR);
        assertEq(threshold, 3 * HBAR);
        assertEq(slippage, 50);
    }

    function test_wrongSignerRejected() public {
        bytes memory params = abi.encode(true);
        uint256 deadline = block.timestamp + 600;
        bytes memory sig = _sign(0xBAD, pausedAction, params, 1, deadline);
        vm.expectRevert(OwnerActions.BadSignature.selector);
        actions.execute(pausedAction, params, 1, deadline, sig);
    }

    function test_replayRejected() public {
        bytes memory params = abi.encode(true);
        uint256 deadline = block.timestamp + 600;
        bytes memory sig = _sign(ownerPk, pausedAction, params, 1, deadline);
        actions.execute(pausedAction, params, 1, deadline, sig);
        vm.expectRevert(OwnerActions.NonceUsed.selector);
        actions.execute(pausedAction, params, 1, deadline, sig);
    }

    function test_expiredRejected() public {
        bytes memory params = abi.encode(true);
        uint256 deadline = block.timestamp + 600;
        bytes memory sig = _sign(ownerPk, pausedAction, params, 1, deadline);
        vm.warp(deadline + 1);
        vm.expectRevert(OwnerActions.Expired.selector);
        actions.execute(pausedAction, params, 1, deadline, sig);
    }

    function test_signedApprovalOfPendingTrade() public {
        vm.prank(agent);
        (uint8 o,, uint256 pid) = vault.requestTrade(address(ex), 0, 15 * HBAR, keccak256("d1"));
        assertEq(o, vault.OUTCOME_PENDING());
        bytes memory params = abi.encode(pid);
        uint256 deadline = block.timestamp + 600;
        bytes memory sig = _sign(ownerPk, approveAction, params, 3, deadline);
        vm.prank(relayer);
        actions.execute(approveAction, params, 3, deadline, sig);
        assertEq(vault.executedTrades(), 1);
    }

    function test_delegateCannotBeSetByOthers() public {
        vm.prank(agent);
        vm.expectRevert(WardenVault.NotOwner.selector);
        vault.setOwnerDelegate(address(0x1234));
    }
}
