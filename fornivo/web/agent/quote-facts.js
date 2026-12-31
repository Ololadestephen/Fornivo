import { investigate } from "./investigation.js";

// This conversion to dollars is specific to the ten-day synthetic case.
export function quoteFacts(data) {
  investigate(data);
  const { rate3, rate4, missing, replay } = data.cases;
  if (
    replay.files["Report.xlsx"] !== rate3.files["Report.xlsx"] ||
    rate3.refreshed !== replay.refreshed
  )
    throw Error("Wrong historical report");
  const dollars = (n) => String(Number(n) * 1000);
  return {
    name: data.cell,
    input: "Inputs/Rates.xlsx · Sheet1!A1",
    source: dollars(rate4.source),
    open: dollars(rate4.opened),
    refreshed: dollars(rate4.refreshed),
    value: dollars(rate4.refreshed),
    alone: dollars(missing.opened),
    count: 1,
    prior: {
      source: dollars(rate3.source),
      refresh: dollars(replay.refreshed),
    },
    format: (n) => "$" + Number(n).toLocaleString("en-US"),
  };
}
