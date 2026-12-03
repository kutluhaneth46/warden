// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {WardenUSD} from "../src/WardenUSD.sol";
import {WardenExchange} from "../src/WardenExchange.sol";
import {WardenVault} from "../src/WardenVault.sol";
import {OwnerActions} from "../src/OwnerActions.sol";

/// Deploys the Warden stack on Hedera testnet and wires the initial mandate.
/// Values sent with `forge script --broadcast` through the JSON RPC relay are in weibar (18 decimals).
contract Deploy is Script {
    function run() external {
        uint256 ownerPk = vm.envUint("HEDERA_OWNER_KEY");
        address owner = vm.addr(ownerPk);
        address agent = vm.envAddress("HEDERA_AGENT_EVM");
        uint256 liquidity = vm.envOr("LIQUIDITY_WEIBAR", uint256(2_000 ether)); // 2,000 HBAR
        uint256 vaultFunds = vm.envOr("VAULT_WEIBAR", uint256(300 ether)); // 300 HBAR

        vm.startBroadcast(ownerPk);

        WardenUSD wusd = new WardenUSD();
        WardenExchange ex = new WardenExchange(wusd);
        wusd.setMinter(address(ex));
        ex.addLiquidity{value: liquidity}();

        WardenVault vault = new WardenVault(owner, agent, wusd);
        OwnerActions actions = new OwnerActions(vault);
        vault.setOwnerDelegate(address(actions));

        vault.setVenueAllowed(address(ex), true);
        vault.setTokenAllowed(address(wusd), true);
        // per trade 20 HBAR, daily 50 HBAR, owner approval above 10 HBAR, no expiry, 1% slippage
        vault.setPolicy(uint128(20e8), uint128(50e8), uint128(10e8), 0, 100);
        vault.deposit{value: vaultFunds}();

        vm.stopBroadcast();

        console.log("WUSD", address(wusd));
        console.log("EXCHANGE", address(ex));
        console.log("VAULT", address(vault));
        console.log("ACTIONS", address(actions));

        string memory json = "deploy";
        vm.serializeAddress(json, "wusd", address(wusd));
        vm.serializeAddress(json, "exchange", address(ex));
        vm.serializeAddress(json, "vault", address(vault));
        string memory out = vm.serializeAddress(json, "actions", address(actions));
        vm.writeJson(out, "../deployments/testnet.json");
    }
}
