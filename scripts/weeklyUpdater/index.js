import db from "../../config/db.js";
import { fetchFullFundData } from "./services/fetchFullFundData.js";
import { updateFundData } from "./services/updateFundData.js";
import { mapFullDataToDatabase } from "./utils/dataMapper.js";

export async function weeklyUpdateFunds() {
  console.log("🚀 Weekly Updater started..");

  const allFunds = await db.mutual_fund.findMany({
    select: { id: true, code: true },
  });

  const BATCH_SIZE = 15;
  let updatedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < allFunds.length; i += BATCH_SIZE) {
    const batch = allFunds.slice(i, i + BATCH_SIZE);

    const apiPromises = batch.map(async ({ id, code }) => {
      try {
        // call 50 api's in parallel
        const fundData = await fetchFullFundData(code);

        if (!fundData) {
          skippedCount++;
          console.warn(`⚠️ Skipping ${code}: no fund data returned`);
          return;
        }

        // update database
        const mappedData = mapFullDataToDatabase(fundData);
        await updateFundData(id, mappedData);
        updatedCount++;
      } catch (error) {
        failedCount++;
        console.error("❌", error.message);
      }
    });

    await Promise.allSettled(apiPromises);

    // 3s delay after every batch
    await new Promise((resolve) => {
      setTimeout(resolve, 3000);
    });
  }

  // Log summary & exit
  console.log(" ------------- Summary------------- ");
  console.log(`✅ Updated: ${updatedCount} / ${allFunds.length} funds`);
  console.log(`⚠️ Skipped: ${skippedCount} funds`);
  console.log(`❌ Failed: ${failedCount} funds`);

  await db.$disconnect();
  // Fail the workflow only if more than 5% of funds fail
  const MAX_FAILURE_RATE = 0.05;
  process.exit(failedCount > allFunds.length * MAX_FAILURE_RATE ? 1 : 0);
}



weeklyUpdateFunds().catch(async (error) => {
  console.error("⭕ Error in Weekly Updater:", error);
  await db.$disconnect();
  process.exit(1);
});
