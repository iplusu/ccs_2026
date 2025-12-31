// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Stores an anchored accumulator state hash (prototype).
contract AccumulatorAnchor {
    address public updater;
    bytes32 public stateHash;
    uint64 public epoch;
    uint64 public updatedAt;

    event Updated(bytes32 indexed stateHash, uint64 indexed epoch, uint64 updatedAt);

    modifier onlyUpdater() {
        require(msg.sender == updater, "not updater");
        _;
    }

    constructor(address updater_) {
        require(updater_ != address(0), "zero");
        updater = updater_;
    }

    function updateState(bytes32 stateHash_, uint64 epoch_) external onlyUpdater {
        stateHash = stateHash_;
        epoch = epoch_;
        updatedAt = uint64(block.timestamp);
        emit Updated(stateHash_, epoch_, updatedAt);
    }
}
