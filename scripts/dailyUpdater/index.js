import axios from "axios";
import pLimit from "p-limit";
import db from "../../config/db.js";
import { getAllFunds } from "./services/getAllFunds.js";
import { updateNavAndReturns } from "./services/updateNavAndReturns.js";
import { getReturns } from "./utils/getReturns.js";
import { parseDDMMYYYY } from "./utils/parseDDMMYYYY.js";
import { getDayChangePercent } from "./utils/returnCalculator.js";

const limit = pLimit(5);
const MIN_REQUEST_INTERVAL_MS = 250; // 4 req/s (safely under 5 req/s limit)
let nextRequestTime = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function scheduleRequest() {
  const now = Date.now();
  const waitMs = Math.max(0, nextRequestTime - now);
  nextRequestTime = Math.max(now, nextRequestTime) + MIN_REQUEST_INTERVAL_MS;
  if (waitMs > 0) {
    await sleep(waitMs);
  }
}

async function fetchWithRetry(url, maxRetries = 3) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    await scheduleRequest();
    try {
      return await axios.get(url);
    } catch (error) {
      const status = error.response?.status;
      const isRetryable = status === 429 || (status >= 500 && status < 600) || !status;
      if (!isRetryable || attempt === maxRetries) {
        throw error;
      }

      const retryAfterSec = Number(error.response?.headers?.["retry-after"]);
      const backoffMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? retryAfterSec * 1000
          : 2000 * 2 ** attempt;

      console.warn(
        `⏳ Rate limited/error (${status ?? error.code}) for ${url}, retrying in ${backoffMs}ms (attempt ${attempt + 1}/${maxRetries})`
      );
      await sleep(backoffMs);
    }
  }
}

async function dailyUpdater() {
  console.log("🚀 Daily Updater started..");

  let updatedCount = 0;
  let failedCount = 0;

  const allFunds = await getAllFunds();

  const updatePromises = allFunds.map(({ id, scheme_code, nav }) =>
    limit(async () => {
      try {
        const { data } = await fetchWithRetry(
          `${process.env.MF_API_BASE_URL}/${scheme_code}`
        );
        const navData = data?.data;

        if (!Array.isArray(navData) || navData.length < 2) {
          console.log(`⚠️ Skipping ${scheme_code}: insufficient NAV data`);
          return;
        }

        // Skip if NAV date not updated (i.e., no new NAV)
        const apiNavDate = parseDDMMYYYY(navData[0].date);
        const dbNavDate = new Date(nav?.date);
        if (apiNavDate <= dbNavDate || !apiNavDate) return;

        // Get new return percentages & dayChangePercent
        const returnsObject = getReturns(navData);
        const dayChangePercent = getDayChangePercent(navData);

        // Update database
        await updateNavAndReturns(id, navData, returnsObject, dayChangePercent);

        updatedCount++;
      } catch (error) {
        failedCount++;
        console.error(`❌ Failed  ${scheme_code} (ID: ${id}):`, error.message);
      }
    })
  );

  await Promise.allSettled(updatePromises);

  console.log("\n📈 Summary: ");
  console.log(`✅ Updated: ${updatedCount} / ${allFunds.length} funds`);
  console.log(`❌ Failed: ${failedCount} funds`);

  await db.$disconnect();
  process.exit(failedCount === 0 ? 0 : 1);
}

dailyUpdater().catch(async (error) => {
  console.error("🔴⭕ Error in Daily Updater:", error);
  await db.$disconnect();
  process.exit(1);
});
