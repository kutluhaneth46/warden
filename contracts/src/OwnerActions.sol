// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ECDSA} from "../lib/openzeppelin-contracts/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "../lib/openzeppelin-contracts/contracts/utils/cryptography/MessageHashUtils.sol";
import {WardenUSD} from "./WardenUSD.sol";
import {WardenExchange} from "./WardenExchange.sol";
import {WardenVault} from "./WardenVault.sol";

/// @title OwnerActions
/// @notice Lets the owner manage the vault from the dashboard without exposing the owner key to a server.
/// The owner signs an EIP 712 action in the browser. Anyone, including a gas relay, can submit it.
/// The vault only accepts the action if the signature recovers to the vault owner and the nonce is unused.
contract OwnerActions {
    using ECDSA for bytes32;

    uint8 public constant ACTION_SET_POLICY = 1;
    uint8 public constant ACTION_SET_PAUSED = 2;
    uint8 public constant ACTION_SET_AGENT = 3;
    uint8 public constant ACTION_APPROVE_PROPOSAL = 4;
    uint8 public constant ACTION_REJECT_PROPOSAL = 5;
    uint8 public constant ACTION_SET_VENUE = 6;
    uint8 public constant ACTION_SET_TOKEN = 7;

    bytes32 public constant ACTION_TYPEHASH = keccak256(
        "OwnerAction(uint8 action,bytes32 paramsHash,uint256 nonce,uint256 deadline)"
    );
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    WardenVault public immutable vault;
    mapping(uint256 => bool) public nonceUsed;

    event OwnerActionExecuted(uint8 indexed action, uint256 indexed nonce, address indexed relayer);

    error BadSignature();
    error Expired();
    error NonceUsed();
    error UnknownAction();
    error VaultCallFailed(bytes reason);

    constructor(WardenVault vault_) {
        vault = vault_;
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256(bytes("Warden")), keccak256(bytes("1")), block.chainid, address(this))
        );
    }

    function hashAction(uint8 action, bytes32 paramsHash, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        bytes32 structHash = keccak256(abi.encode(ACTION_TYPEHASH, action, paramsHash, nonce, deadline));
        return MessageHashUtils.toTypedDataHash(domainSeparator(), structHash);
    }

    /// @param params ABI encoded parameters for the action.
    function execute(uint8 action, bytes calldata params, uint256 nonce, uint256 deadline, bytes calldata signature)
        external
        returns (bytes memory)
    {
        if (block.timestamp > deadline) revert Expired();
        if (nonceUsed[nonce]) revert NonceUsed();
        address signer = hashAction(action, keccak256(params), nonce, deadline).recover(signature);
        if (signer != vault.owner()) revert BadSignature();
        nonceUsed[nonce] = true;

        bytes memory data = _encode(action, params);
        (bool ok, bytes memory ret) = address(vault).call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        emit OwnerActionExecuted(action, nonce, msg.sender);
        return ret;
    }

    function _encode(uint8 action, bytes calldata params) internal pure returns (bytes memory) {
        if (action == ACTION_SET_POLICY) {
            (uint128 cap, uint128 daily, uint128 threshold, uint64 expiry, uint16 slippage) =
                abi.decode(params, (uint128, uint128, uint128, uint64, uint16));
            return abi.encodeCall(WardenVault.setPolicy, (cap, daily, threshold, expiry, slippage));
        }
        if (action == ACTION_SET_PAUSED) {
            return abi.encodeCall(WardenVault.setPaused, (abi.decode(params, (bool))));
        }
        if (action == ACTION_SET_AGENT) {
            return abi.encodeCall(WardenVault.setAgent, (abi.decode(params, (address))));
        }
        if (action == ACTION_APPROVE_PROPOSAL) {
            return abi.encodeCall(WardenVault.approveProposal, (abi.decode(params, (uint256))));
        }
        if (action == ACTION_REJECT_PROPOSAL) {
            return abi.encodeCall(WardenVault.rejectProposal, (abi.decode(params, (uint256))));
        }
        if (action == ACTION_SET_VENUE) {
            (address venue, bool allowed) = abi.decode(params, (address, bool));
            return abi.encodeCall(WardenVault.setVenueAllowed, (venue, allowed));
        }
        if (action == ACTION_SET_TOKEN) {
            (address token, bool allowed) = abi.decode(params, (address, bool));
            return abi.encodeCall(WardenVault.setTokenAllowed, (token, allowed));
        }
        revert UnknownAction();
    }
}
