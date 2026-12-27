// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract CrossPromo {
    struct Campaign { address source; address target; uint limit; uint used; uint expiry; }
    enum Status { None, Issued, Confirmed, Cancelled }

    address public admin;
    uint public campaignCount;
    mapping(address => bool) public isShop;
    mapping(uint => Campaign) public campaigns;
    mapping(uint => mapping(bytes32 => Status)) public referrals;

    event ShopApproved(address shop);
    event CampaignCreated(uint id, address source, address target, uint limit, uint expiry);
    event Issued(uint id, bytes32 codeHash);
    event Confirmed(uint id, bytes32 codeHash);
    event Cancelled(uint id, bytes32 codeHash);

    constructor() { admin = msg.sender; }

    function approveShop(address shop) external {
        require(msg.sender == admin, "Only admin");
        isShop[shop] = true;
        emit ShopApproved(shop);
    }

    // Called by the shop that receives customers
    function createCampaign(address source, uint limit, uint daysValid) external {
        require(isShop[msg.sender] && isShop[source], "Shop not approved");
        require(source != msg.sender, "Same shop");
        require(limit > 0 && daysValid > 0, "Bad values");
        uint expiry = block.timestamp + daysValid * 1 days;
        campaigns[++campaignCount] = Campaign(source, msg.sender, limit, 0, expiry);
        emit CampaignCreated(campaignCount, source, msg.sender, limit, expiry);
    }

    function hashCode(string calldata code) public pure returns (bytes32) {
        return keccak256(bytes(code));
    }

    function issue(uint id, bytes32 codeHash) external {
        require(msg.sender == campaigns[id].source, "Not the source shop");
        require(block.timestamp < campaigns[id].expiry, "Expired");
        require(referrals[id][codeHash] == Status.None, "Code already used");
        referrals[id][codeHash] = Status.Issued;
        emit Issued(id, codeHash);
    }

    function cancel(uint id, bytes32 codeHash) external {
        require(msg.sender == campaigns[id].source, "Not the source shop");
        require(referrals[id][codeHash] == Status.Issued, "Cannot cancel");
        referrals[id][codeHash] = Status.Cancelled;
        emit Cancelled(id, codeHash);
    }

    function confirm(uint id, string calldata code) external {
        Campaign storage c = campaigns[id];
        require(msg.sender == c.target, "Not the target shop");
        require(block.timestamp < c.expiry, "Expired");
        require(c.used < c.limit, "Limit reached");
        bytes32 h = hashCode(code);
        require(referrals[id][h] == Status.Issued, "Invalid or used code");
        referrals[id][h] = Status.Confirmed;
        c.used++;
        emit Confirmed(id, h);
    }
}