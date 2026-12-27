# CrossPromo

Static page for the CrossPromo contract on **Sepolia (chain 11155111)**.

## Run

Open `index.html` in a browser with MetaMask installed, or serve the folder:

```
npx serve .
```

For a live test, host the whole folder (the page needs `vendor/ethers.umd.min.js` next to it).

## Use

1. Paste the deployed contract address and click **Connect wallet**. MetaMask switches to Sepolia (and offers to add it if missing).
2. **Admin**: approve a shop wallet from the admin account.
3. **Sending shop**: create a campaign (`partner shop`, `referral limit`, `days valid`), then issue a code for the campaign number shown in Shared history. The code is 32 hex characters (8 groups of 4); click it to copy.
4. **Receiving shop**: enter the campaign number and the customer's full code to confirm the visit.

The last contract address is remembered in `localStorage`.

## Notes

- Codes are hashed with `ethers.id(CODE)` where `CODE` is the uppercase dashed form (`XXXX-XXXX-...`). `issue` and `cancel` send that hash. `confirm` sends the plain code string, so the contract's `confirm` must compute `keccak256(bytes(code))` on the same uppercase dashed string, otherwise it reverts.
- Shared history reads the last 50,000 blocks in 2,000-block chunks.
# to chek live 
             - https://crosspromo.netlify.app/