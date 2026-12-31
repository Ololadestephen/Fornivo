import { checkPair, checkArchive } from "../receipt.js";

async function sampleBlob(path) {
  const response = await fetch(path, {
    redirect: "error",
    credentials: "omit",
  });
  if (!response.ok) throw new Error();
  return response.blob();
}

// Both examples use a separate recorded check and a generated two-file ZIP.
// Verify the ZIP and member bytes before making either download available.
export async function loadSample(name) {
  if (name !== "matched" && name !== "budget")
    throw new Error("Unknown example");
  const [zip, doc] = await Promise.all([
    sampleBlob("/demo/" + name + ".zip"),
    sampleBlob("/" + name + ".json"),
  ]);
  if (name === "matched")
    return { zip, doc, receipt: await checkPair(zip, doc) };
  const data = JSON.parse(await doc.text());
  const { files, archive } = data.selection;
  const checked = await checkArchive(zip, {
    archive,
    report: files[0].sha256,
    source: files[1].sha256,
  });
  if (checked.files.some((file, i) => file.name !== files[i].name))
    throw new Error("Unexpected filename");
  return { zip, data };
}

export function engineDate(engine, checked) {
  return (
    engine.split(" ").slice(0, 2).join(" ") +
    " · " +
    checked.slice(0, 10) +
    " UTC"
  );
}
