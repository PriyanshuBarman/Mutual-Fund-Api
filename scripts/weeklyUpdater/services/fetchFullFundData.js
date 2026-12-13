import axios from "axios";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const fetchFullFundData = async (fundCode, maxRetries = 3) => {
  const url = `${process.env.FULL_FUND_DATA_API}${fundCode}.json`;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const { data } = await axios.get(url, { timeout: 15000 });
      return data[0];
    } catch (error) {
      const status = error.response?.status;
      const isRetryable = status === 429 || (status >= 500 && status < 600);

      if (!isRetryable || attempt === maxRetries) {
        throw new Error(`Error At fetchFullFundData: ${error.message}`);
      }

      const retryAfterSec = Number(error.response?.headers?.["retry-after"]);
      const backoffMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? retryAfterSec * 1000
          : 2000 * 2 ** attempt;

      await sleep(backoffMs);
    }
  }
};
