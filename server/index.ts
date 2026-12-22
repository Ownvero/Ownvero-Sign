import { init, origin, pool } from "./db.js";
import { app } from "./app.js";
import { tick } from "./jobs.js";
await init();
const server = app.listen(
  Number(process.env.PORT || new URL(origin).port || 4317),
  process.env.HOST || "127.0.0.1",
  () => console.log("Ownvero Sign ready at " + origin),
);
let stopping = false;
async function work() {
  try {
    await tick();
  } catch {
    console.error("Delivery sweep failed");
  } finally {
    if (!stopping) setTimeout(work, 10000).unref();
  }
}
void work();
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stopping = true;
    server.close(() => void pool.end());
  });
