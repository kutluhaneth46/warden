// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {WardenUSD} from "./WardenUSD.sol";
import {WardenExchange} from "./WardenExchange.sol";

/// @title WardenVault
/// @notice An onchain spending mandate between a treasury owner and an autonomous trading agent.
/// The owner deposits HBAR and sets the rules. The agent can only ask the vault to trade.
/// The vault checks every rule itself and executes the swap, so the agent never holds the funds
/// and cannot move them anywhere the owner did not allow.
///
/// Rules enforced here, not in the agent:
/// - per trade cap (HBAR value)
/// - rolling 24 hour budget (HBAR value)
/// - human approval threshold: larger trades wait for the owner
/// - venue allowlist and token allowlist
/// - mandate expiry
/// - owner pause and agent revocation
///
/// Policy breaches are recorded, not reverted: the call succeeds, emits `TradeRejected` and returns
/// a reason code, so every blocked attempt is visible on HashScan and can be mirrored to HCS.
contract WardenVault {
    uint8 public constant SIDE_BUY = 0; // spend HBAR, receive WUSD
    uint8 public constant SIDE_SELL = 1; // spend WUSD, receive HBAR

    uint8 public constant OUTCOME_EXECUTED = 1;
    uint8 public constant OUTCOME_PENDING = 2;
    uint8 public constant OUTCOME_REJECTED = 3;

    uint8 public constant REASON_OK = 0;
    uint8 public constant REASON_PAUSED = 1;
    uint8 public constant REASON_EXPIRED = 2;
    uint8 public constant REASON_VENUE_NOT_ALLOWED = 3;
    uint8 public constant REASON_TOKEN_NOT_ALLOWED = 4;
    uint8 public constant REASON_OVER_PER_TRADE_CAP = 5;
    uint8 public constant REASON_OVER_DAILY_BUDGET = 6;
    uint8 public constant REASON_INSUFFICIENT_FUNDS = 7;
    uint8 public constant REASON_SLIPPAGE = 8;

    uint256 public constant DAY = 1 days;
    uint256 public constant PROPOSAL_TTL = 1 days;

    struct Policy {
        uint128 perTradeCap; // tinybar
        uint128 dailyBudget; // tinybar
        uint128 approvalThreshold; // tinybar, 0 disables human approval
        uint64 expiry; // unix seconds, 0 means no expiry
        uint16 maxSlippageBps; // applied by the vault when it computes minOut
        bool paused;
    }

    struct Window {
        uint64 start;
        uint128 spent; // tinybar
    }

    struct Proposal {
        uint64 createdAt;
        uint8 side;
        uint8 status; // 0 pending, 1 executed, 2 rejected by owner, 3 expired or failed
        address venue;
        uint128 amountIn;
        uint128 hbarValue;
        bytes32 decisionId;
    }

    address public owner;
    address public agent;
    /// @notice Optional contract allowed to act as the owner, used by OwnerActions for signed dashboard actions.
    address public ownerDelegate;
    WardenUSD public immutable wusd;
    string public auditTopicId;

    Policy public policy;
    Window public window;

    mapping(address => bool) public venueAllowed;
    mapping(address => bool) public tokenAllowed;
    address[] public venues;

    Proposal[] public proposals;

    uint256 public executedTrades;
    uint256 public rejectedTrades;
    uint256 public totalHbarTraded;

    uint256 private locked = 1;

    event AgentSet(address indexed agent);
    event PolicyUpdated(
        uint128 perTradeCap, uint128 dailyBudget, uint128 approvalThreshold, uint64 expiry, uint16 maxSlippageBps
    );
    event PausedSet(bool paused);
    event VenueAllowed(address indexed venue, bool allowed);
    event TokenAllowed(address indexed token, bool allowed);
    event AuditTopicSet(string topicId);
    event Deposited(address indexed from, uint256 amount);
    event Withdrawn(address indexed to, uint256 hbarAmount, uint256 wusdAmount);
    event TradeExecuted(
        bytes32 indexed decisionId,
        address indexed venue,
        uint8 side,
        uint256 amountIn,
        uint256 amountOut,
        uint256 hbarValue,
        uint256 proposalId
    );
    event TradeRejected(bytes32 indexed decisionId, address indexed venue, uint8 side, uint256 amountIn, uint8 reason);
    event ApprovalRequested(
        uint256 indexed proposalId, bytes32 indexed decisionId, address indexed venue, uint8 side, uint256 amountIn, uint256 hbarValue
    );
    event ProposalResolved(uint256 indexed proposalId, uint8 status);

    error NotOwner();
    error NotAgent();
    error Reentrancy();
    error TransferFailed();
    error BadProposal();
    error ProposalNotPending();

    event OwnerDelegateSet(address indexed delegate);

    modifier onlyOwner() {
        if (msg.sender != owner && (ownerDelegate == address(0) || msg.sender != ownerDelegate)) revert NotOwner();
        _;
    }

    function setOwnerDelegate(address delegate) external {
        if (msg.sender != owner) revert NotOwner();
        ownerDelegate = delegate;
        emit OwnerDelegateSet(delegate);
    }

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address owner_, address agent_, WardenUSD wusd_) {
        owner = owner_;
        agent = agent_;
        wusd = wusd_;
        emit AgentSet(agent_);
    }

    // ---------------------------------------------------------------- owner controls

    function setAgent(address agent_) external onlyOwner {
        agent = agent_;
        emit AgentSet(agent_);
    }

    function setPolicy(
        uint128 perTradeCap,
        uint128 dailyBudget,
        uint128 approvalThreshold,
        uint64 expiry,
        uint16 maxSlippageBps
    ) external onlyOwner {
        policy.perTradeCap = perTradeCap;
        policy.dailyBudget = dailyBudget;
        policy.approvalThreshold = approvalThreshold;
        policy.expiry = expiry;
        policy.maxSlippageBps = maxSlippageBps;
        emit PolicyUpdated(perTradeCap, dailyBudget, approvalThreshold, expiry, maxSlippageBps);
    }

    function setPaused(bool paused) external onlyOwner {
        policy.paused = paused;
        emit PausedSet(paused);
    }

    function setVenueAllowed(address venue, bool allowed) external onlyOwner {
        if (allowed && !venueAllowed[venue]) venues.push(venue);
        venueAllowed[venue] = allowed;
        emit VenueAllowed(venue, allowed);
    }

    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        tokenAllowed[token] = allowed;
        emit TokenAllowed(token, allowed);
    }

    function setAuditTopicId(string calldata topicId) external onlyOwner {
        auditTopicId = topicId;
        emit AuditTopicSet(topicId);
    }

    function deposit() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    function withdraw(uint256 hbarAmount, uint256 wusdAmount) external onlyOwner nonReentrant {
        if (hbarAmount > 0) {
            (bool ok,) = payable(owner).call{value: hbarAmount}("");
            if (!ok) revert TransferFailed();
        }
        if (wusdAmount > 0) {
            require(wusd.transfer(owner, wusdAmount), "WUSD transfer failed");
        }
        emit Withdrawn(owner, hbarAmount, wusdAmount);
    }

    // ---------------------------------------------------------------- agent entry point

    /// @notice The agent asks the vault to trade. Returns (outcome, reason, proposalId).
    function requestTrade(address venue, uint8 side, uint256 amountIn, bytes32 decisionId)
        external
        nonReentrant
        returns (uint8 outcome, uint8 reason, uint256 proposalId)
    {
        if (msg.sender != agent) revert NotAgent();
        uint256 hbarValue = _hbarValue(venue, side, amountIn);
        reason = _checkPolicy(venue, side, amountIn, hbarValue);
        if (reason != REASON_OK) {
            rejectedTrades++;
            emit TradeRejected(decisionId, venue, side, amountIn, reason);
            return (OUTCOME_REJECTED, reason, 0);
        }
        if (policy.approvalThreshold != 0 && hbarValue > policy.approvalThreshold) {
            proposals.push(
                Proposal({
                    createdAt: uint64(block.timestamp),
                    side: side,
                    status: 0,
                    venue: venue,
                    amountIn: uint128(amountIn),
                    hbarValue: uint128(hbarValue),
                    decisionId: decisionId
                })
            );
            proposalId = proposals.length;
            emit ApprovalRequested(proposalId, decisionId, venue, side, amountIn, hbarValue);
            return (OUTCOME_PENDING, REASON_OK, proposalId);
        }
        (bool ok, uint8 why) = _execute(venue, side, amountIn, hbarValue, decisionId, 0);
        if (!ok) {
            rejectedTrades++;
            emit TradeRejected(decisionId, venue, side, amountIn, why);
            return (OUTCOME_REJECTED, why, 0);
        }
        return (OUTCOME_EXECUTED, REASON_OK, 0);
    }

    // ---------------------------------------------------------------- owner approvals

    function approveProposal(uint256 proposalId) external onlyOwner nonReentrant returns (uint8 outcome, uint8 reason) {
        Proposal storage p = _pending(proposalId);
        if (block.timestamp > p.createdAt + PROPOSAL_TTL) {
            p.status = 3;
            emit ProposalResolved(proposalId, 3);
            return (OUTCOME_REJECTED, REASON_EXPIRED);
        }
        uint256 hbarValue = _hbarValue(p.venue, p.side, p.amountIn);
        reason = _checkPolicy(p.venue, p.side, p.amountIn, hbarValue);
        // The owner is approving, so the approval threshold itself is skipped. Caps still apply.
        if (reason != REASON_OK) {
            emit TradeRejected(p.decisionId, p.venue, p.side, p.amountIn, reason);
            return (OUTCOME_REJECTED, reason);
        }
        (bool ok, uint8 why) = _execute(p.venue, p.side, p.amountIn, hbarValue, p.decisionId, proposalId);
        if (!ok) {
            emit TradeRejected(p.decisionId, p.venue, p.side, p.amountIn, why);
            return (OUTCOME_REJECTED, why);
        }
        p.status = 1;
        emit ProposalResolved(proposalId, 1);
        return (OUTCOME_EXECUTED, REASON_OK);
    }

    function rejectProposal(uint256 proposalId) external onlyOwner {
        Proposal storage p = _pending(proposalId);
        p.status = 2;
        emit ProposalResolved(proposalId, 2);
    }

    // ---------------------------------------------------------------- views

    function proposalCount() external view returns (uint256) {
        return proposals.length;
    }

    function venueCount() external view returns (uint256) {
        return venues.length;
    }

    /// @notice Budget left in the current 24 hour window, in tinybar.
    function dailyRemaining() public view returns (uint256) {
        uint256 spent = block.timestamp >= window.start + DAY ? 0 : window.spent;
        return policy.dailyBudget > spent ? policy.dailyBudget - spent : 0;
    }

    function hbarBalance() external view returns (uint256) {
        return address(this).balance;
    }

    function wusdBalance() external view returns (uint256) {
        return wusd.balanceOf(address(this));
    }

    // ---------------------------------------------------------------- internal

    function _pending(uint256 proposalId) internal view returns (Proposal storage p) {
        if (proposalId == 0 || proposalId > proposals.length) revert BadProposal();
        p = proposals[proposalId - 1];
        if (p.status != 0) revert ProposalNotPending();
    }

    function _hbarValue(address venue, uint8 side, uint256 amountIn) internal view returns (uint256) {
        if (side == SIDE_BUY) return amountIn;
        WardenExchange ex = WardenExchange(payable(venue));
        uint256 rh = ex.reserveHbar();
        uint256 rw = ex.reserveWusd();
        if (rw == 0) return 0;
        return (amountIn * rh) / rw;
    }

    function _checkPolicy(address venue, uint8 side, uint256 amountIn, uint256 hbarValue)
        internal
        view
        returns (uint8)
    {
        Policy memory p = policy;
        if (p.paused) return REASON_PAUSED;
        if (p.expiry != 0 && block.timestamp > p.expiry) return REASON_EXPIRED;
        if (!venueAllowed[venue]) return REASON_VENUE_NOT_ALLOWED;
        address token = address(WardenExchange(payable(venue)).wusd());
        if (!tokenAllowed[token]) return REASON_TOKEN_NOT_ALLOWED;
        if (hbarValue > p.perTradeCap) return REASON_OVER_PER_TRADE_CAP;
        if (hbarValue > dailyRemaining()) return REASON_OVER_DAILY_BUDGET;
        if (side == SIDE_BUY) {
            if (address(this).balance < amountIn) return REASON_INSUFFICIENT_FUNDS;
        } else {
            if (wusd.balanceOf(address(this)) < amountIn) return REASON_INSUFFICIENT_FUNDS;
        }
        return REASON_OK;
    }

    function _execute(
        address venue,
        uint8 side,
        uint256 amountIn,
        uint256 hbarValue,
        bytes32 decisionId,
        uint256 proposalId
    ) internal returns (bool, uint8) {
        WardenExchange ex = WardenExchange(payable(venue));
        uint256 out;
        if (side == SIDE_BUY) {
            uint256 minOut = _minOut(ex.getAmountOut(amountIn, ex.reserveHbar(), ex.reserveWusd()));
            try ex.swapHbarForWusd{value: amountIn}(minOut, address(this)) returns (uint256 o) {
                out = o;
            } catch {
                return (false, REASON_SLIPPAGE);
            }
        } else {
            uint256 minOut = _minOut(ex.getAmountOut(amountIn, ex.reserveWusd(), ex.reserveHbar()));
            wusd.approve(venue, amountIn);
            try ex.swapWusdForHbar(amountIn, minOut, address(this)) returns (uint256 o) {
                out = o;
            } catch {
                return (false, REASON_SLIPPAGE);
            }
        }
        _consumeBudget(hbarValue);
        executedTrades++;
        totalHbarTraded += hbarValue;
        emit TradeExecuted(decisionId, venue, side, amountIn, out, hbarValue, proposalId);
        return (true, REASON_OK);
    }

    function _minOut(uint256 quoted) internal view returns (uint256) {
        return (quoted * (10_000 - policy.maxSlippageBps)) / 10_000;
    }

    function _consumeBudget(uint256 hbarValue) internal {
        if (block.timestamp >= window.start + DAY) {
            window.start = uint64(block.timestamp);
            window.spent = uint128(hbarValue);
        } else {
            window.spent += uint128(hbarValue);
        }
    }

    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }
}
