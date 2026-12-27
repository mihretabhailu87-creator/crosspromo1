const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const CODE = "ABCD-EF01-ABCD-EF01-ABCD-EF01-ABCD-EF01";
const hash = (c) => ethers.id(c);

describe("CrossPromo", function () {
  let contract, admin, shopA, shopB, other;

  beforeEach(async function () {
    [admin, shopA, shopB, other] = await ethers.getSigners();
    contract = await (await ethers.getContractFactory("CrossPromo")).deploy();
    await contract.waitForDeployment();
    await contract.approveShop(shopA.address);
    await contract.approveShop(shopB.address);
  });

  async function newCampaign(limit = 2, days = 30) {
    await contract.connect(shopB).createCampaign(shopA.address, limit, days);
    return contract.campaignCount();
  }

  describe("approveShop", function () {
    it("sets the deployer as admin and approves shops", async function () {
      expect(await contract.admin()).to.equal(admin.address);
      expect(await contract.isShop(shopA.address)).to.equal(true);
      expect(await contract.isShop(other.address)).to.equal(false);
    });
    it("emits ShopApproved", async function () {
      await expect(contract.approveShop(other.address)).to.emit(contract, "ShopApproved").withArgs(other.address);
    });
    it("rejects non-admin", async function () {
      await expect(contract.connect(shopA).approveShop(other.address)).to.be.revertedWith("Only admin");
    });
  });

  describe("createCampaign", function () {
    it("creates campaign 1 with source, target, limit and expiry", async function () {
      const tx = contract.connect(shopB).createCampaign(shopA.address, 2, 30);
      await expect(tx).to.emit(contract, "CampaignCreated");
      const c = await contract.campaigns(1);
      expect(c.source).to.equal(shopA.address);
      expect(c.target).to.equal(shopB.address);
      expect(c.limit).to.equal(2n);
      expect(c.used).to.equal(0n);
      expect(await contract.campaignCount()).to.equal(1n);
      const now = await time.latest();
      expect(c.expiry).to.equal(BigInt(now) + 30n * 86400n);
    });
    it("rejects unapproved caller or source", async function () {
      await expect(contract.connect(other).createCampaign(shopA.address, 2, 30)).to.be.revertedWith("Shop not approved");
      await expect(contract.connect(shopB).createCampaign(other.address, 2, 30)).to.be.revertedWith("Shop not approved");
    });
    it("rejects same shop", async function () {
      await expect(contract.connect(shopA).createCampaign(shopA.address, 2, 30)).to.be.revertedWith("Same shop");
    });
    it("rejects zero limit or days", async function () {
      await expect(contract.connect(shopB).createCampaign(shopA.address, 0, 30)).to.be.revertedWith("Bad values");
      await expect(contract.connect(shopB).createCampaign(shopA.address, 2, 0)).to.be.revertedWith("Bad values");
    });
  });

  describe("issue / cancel / confirm", function () {
    let id;
    beforeEach(async function () { id = await newCampaign(); });

    it("issue stores Issued and emits Issued with the hash", async function () {
      const h = hash(CODE);
      await expect(contract.connect(shopA).issue(id, h)).to.emit(contract, "Issued").withArgs(id, h);
      expect(await contract.referrals(id, h)).to.equal(1n);
    });
    it("issue only by source shop and before expiry", async function () {
      await expect(contract.connect(shopB).issue(id, hash(CODE))).to.be.revertedWith("Not the source shop");
      await time.increase(31 * 86400);
      await expect(contract.connect(shopA).issue(id, hash(CODE))).to.be.revertedWith("Expired");
    });
    it("issue rejects reused code", async function () {
      await contract.connect(shopA).issue(id, hash(CODE));
      await expect(contract.connect(shopA).issue(id, hash(CODE))).to.be.revertedWith("Code already used");
    });
    it("cancel sets Cancelled, emitted, source-only, only while Issued", async function () {
      const h = hash(CODE);
      await expect(contract.connect(shopA).cancel(id, h)).to.be.revertedWith("Cannot cancel");
      await contract.connect(shopA).issue(id, h);
      await expect(contract.connect(shopB).cancel(id, h)).to.be.revertedWith("Not the source shop");
      await expect(contract.connect(shopA).cancel(id, h)).to.emit(contract, "Cancelled").withArgs(id, h);
      expect(await contract.referrals(id, h)).to.equal(3n);
      await expect(contract.connect(shopA).cancel(id, h)).to.be.revertedWith("Cannot cancel");
    });

    it("confirm accepts the plaintext whose keccak256 matches issue's hash", async function () {
      await contract.connect(shopA).issue(id, hash(CODE));
      await expect(contract.connect(shopB).confirm(id, CODE)).to.emit(contract, "Confirmed").withArgs(id, hash(CODE));
      expect(await contract.referrals(id, hash(CODE))).to.equal(2n);
      expect((await contract.campaigns(id)).used).to.equal(1n);
    });
    it("confirm matches CrossPromo.hashCode and ethers.id", async function () {
      expect(await contract.hashCode(CODE)).to.equal(hash(CODE));
    });
    it("confirm fails for a differently formatted code", async function () {
      await contract.connect(shopA).issue(id, hash(CODE));
      await expect(contract.connect(shopB).confirm(id, CODE.toLowerCase())).to.be.revertedWith("Invalid or used code");
      await expect(contract.connect(shopB).confirm(id, CODE.replace(/-/g, ""))).to.be.revertedWith("Invalid or used code");
    });
    it("confirm cannot reuse or confirm a cancelled code", async function () {
      const h = hash(CODE);
      await contract.connect(shopA).issue(id, h);
      await contract.connect(shopB).confirm(id, CODE);
      await expect(contract.connect(shopB).confirm(id, CODE)).to.be.revertedWith("Invalid or used code");
      const h2 = hash("1111-2222-3333-4444-5555-6666-7777-8888");
      await contract.connect(shopA).issue(id, h2);
      await contract.connect(shopA).cancel(id, h2);
      await expect(contract.connect(shopB).confirm(id, "1111-2222-3333-4444-5555-6666-7777-8888")).to.be.revertedWith("Invalid or used code");
    });
    it("confirm only by target shop", async function () {
      await contract.connect(shopA).issue(id, hash(CODE));
      await expect(contract.connect(shopA).confirm(id, CODE)).to.be.revertedWith("Not the target shop");
      await expect(contract.connect(other).confirm(id, CODE)).to.be.revertedWith("Not the target shop");
    });
    it("confirm fails after expiry", async function () {
      await contract.connect(shopA).issue(id, hash(CODE));
      await time.increase(31 * 86400);
      await expect(contract.connect(shopB).confirm(id, CODE)).to.be.revertedWith("Expired");
    });
    it("confirm enforces the referral limit", async function () {
      const id2 = await newCampaign(1, 30);
      const codes = ["AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-0000-1111", "2222-3333-4444-5555-6666-7777-8888-9999"];
      for (const c of codes) await contract.connect(shopA).issue(id2, hash(c));
      await contract.connect(shopB).confirm(id2, codes[0]);
      await expect(contract.connect(shopB).confirm(id2, codes[1])).to.be.revertedWith("Limit reached");
      expect((await contract.campaigns(id2)).used).to.equal(1n);
    });
    it("campaigns are independent", async function () {
      const id2 = await newCampaign(5, 10);
      await contract.connect(shopA).issue(id, hash(CODE));
      expect(await contract.referrals(id2, hash(CODE))).to.equal(0n);
      await expect(contract.connect(shopB).confirm(id2, CODE)).to.be.revertedWith("Invalid or used code");
    });
  });
});
