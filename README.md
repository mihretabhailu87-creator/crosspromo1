# CrossPromo

Browser-based referral and commission tracker for agents and companies,
connected to the CrossPromo contract on **Sepolia (chain 11155111)**.

## Run

Open `index.html` in a browser with MetaMask installed, or serve the folder:

```
npx serve .
```

For a live test, host the whole folder (the page needs
`vendor/ethers.umd.min.js` next to it).

## Use

1. Paste the deployed contract address and click **Connect wallet**. MetaMask
   switches to Sepolia (and offers to add it if missing).
2. **Admin**: approve agent and company wallets from the admin account.
3. **Company**: create an agreement for an agent, setting the referral limit
   and validity period.
4. **Agent**: issue a client code for the agreement number shown in Shared
   history. Copy the full displayed value: the agreement number, a colon, and
   the 32-character code.
5. **Company**: enter that full value to confirm the referral.

The last contract address is remembered in `localStorage`.

## Notes

- The commission report displays 50 birr per confirmed client. This is a
  browser-side calculation; it is not stored or paid by the contract.
- Codes are hashed with `ethers.id(CODE)` where `CODE` is the uppercase
  dashed form (`XXXX-XXXX-...`). `issue` and `cancel` send that hash.
  `confirm` sends the plain code string, so the contract's `confirm` must
  compute `keccak256(bytes(code))` on the same uppercase dashed string,
  otherwise it reverts.
- Shared history reads the last 50,000 blocks in 2,000-block chunks.

Live app: https://crosspromo.netlify.app/