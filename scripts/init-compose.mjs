import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

// Never regenerate a live installation's keys or put them in terminal output.
const keys = [
  "POSTGRES_PASSWORD",
  "APP_DB_PASSWORD",
  "SECRET",
  "ENCRYPTION_KEYS",
  "EVIDENCE_SEED",
  "SETUP_KEY",
];
try {
  writeFileSync(
    new URL("../.env", import.meta.url),
    keys.map((key) => key + "=" + randomBytes(32).toString("hex")).join("\n") +
      "\nAPP_URL=http://127.0.0.1:4317\nALLOW_MULTIPLE_WORKSPACES=false\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    "Created .env. Restrict access to this account and back it up securely. Read SETUP_KEY privately during onboarding.",
  );
} catch (error) {
  console.error(
    error.code === "EEXIST"
      ? "An environment file already exists. Its keys have been preserved."
      : "Unable to create the environment file. Check directory permissions.",
  );
  process.exitCode = 1;
}
