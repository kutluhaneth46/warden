// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {WardenUSD} from "./WardenUSD.sol";

/// @title WardenExchange
/// @notice A constant product market maker between HBAR and WUSD on Hedera testnet.
/// HBAR amounts are always in tinybar (8 decimals). On the Hedera EVM `msg.value` arrives in
/// tinybar and `call{value:}` sends tinybar, so the same unit is used everywhere.
/// Swaps charge a 0.30% fee that stays in the pool for liquidity providers.
contract WardenExchange {
    uint256 public constant FEE_BPS = 30;
    uint256 public constant BPS = 10_000;

    WardenUSD public immutable wusd;
    address public immutable owner;

    uint256 public reserveHbar; // tinybar
    uint256 public reserveWusd; // 6 decimals
    uint256 public totalShares;
    mapping(address => uint256) public shares;

    uint256 private locked = 1;

    event LiquidityAdded(address indexed provider, uint256 hbarIn, uint256 wusdIn, uint256 shares);
    event Swap(address indexed trader, address indexed recipient, bool hbarIn, uint256 amountIn, uint256 amountOut);

    error NotOwner();
    error Reentrancy();
    error ZeroAmount();
    error InsufficientLiquidity();
    error SlippageExceeded(uint256 amountOut, uint256 minOut);
    error TransferFailed();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(WardenUSD wusd_) {
        wusd = wusd_;
        owner = msg.sender;
    }

    /// @notice Seed or grow liquidity. The owner sends HBAR and the matching WUSD is minted into the pool.
    function addLiquidity() external payable returns (uint256 minted) {
        if (msg.sender != owner) revert NotOwner();
        if (msg.value == 0) revert ZeroAmount();
        uint256 wusdIn;
        if (totalShares == 0) {
            // Initial price: 1 HBAR = 0.05 WUSD. 1 HBAR = 1e8 tinybar, 0.05 WUSD = 5e4 units.
            wusdIn = (msg.value * 5e4) / 1e8;
            minted = msg.value;
        } else {
            wusdIn = (msg.value * reserveWusd) / reserveHbar;
            minted = (msg.value * totalShares) / reserveHbar;
        }
        if (wusdIn == 0 || minted == 0) revert ZeroAmount();
        wusd.mint(address(this), wusdIn);
        reserveHbar += msg.value;
        reserveWusd += wusdIn;
        totalShares += minted;
        shares[msg.sender] += minted;
        emit LiquidityAdded(msg.sender, msg.value, wusdIn, minted);
    }

    /// @notice Swap HBAR for WUSD. Output goes to `recipient`.
    function swapHbarForWusd(uint256 minOut, address recipient) external payable nonReentrant returns (uint256 out) {
        if (msg.value == 0) revert ZeroAmount();
        out = getAmountOut(msg.value, reserveHbar, reserveWusd);
        if (out == 0 || out >= reserveWusd) revert InsufficientLiquidity();
        if (out < minOut) revert SlippageExceeded(out, minOut);
        reserveHbar += msg.value;
        reserveWusd -= out;
        require(wusd.transfer(recipient, out), "WUSD transfer failed");
        emit Swap(msg.sender, recipient, true, msg.value, out);
    }

    /// @notice Swap WUSD held by this contract's caller for HBAR. The caller must approve WUSD first.
    function swapWusdForHbar(uint256 amountIn, uint256 minOut, address recipient)
        external
        nonReentrant
        returns (uint256 out)
    {
        if (amountIn == 0) revert ZeroAmount();
        out = getAmountOut(amountIn, reserveWusd, reserveHbar);
        if (out == 0 || out >= reserveHbar) revert InsufficientLiquidity();
        if (out < minOut) revert SlippageExceeded(out, minOut);
        require(wusd.transferFrom(msg.sender, address(this), amountIn), "WUSD pull failed");
        reserveWusd += amountIn;
        reserveHbar -= out;
        (bool ok,) = payable(recipient).call{value: out}("");
        if (!ok) revert TransferFailed();
        emit Swap(msg.sender, recipient, false, amountIn, out);
    }

    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) public pure returns (uint256) {
        if (reserveIn == 0 || reserveOut == 0) return 0;
        uint256 inWithFee = amountIn * (BPS - FEE_BPS);
        return (inWithFee * reserveOut) / (reserveIn * BPS + inWithFee);
    }

    /// @notice Spot price of 1 HBAR in WUSD, scaled by 1e6 (so 50_000 means 0.05 WUSD).
    function spotPriceWusdPerHbar() external view returns (uint256) {
        if (reserveHbar == 0) return 0;
        return (reserveWusd * 1e8) / reserveHbar;
    }

    receive() external payable {}
}
