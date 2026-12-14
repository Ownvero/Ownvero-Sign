import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { browser, register } from "./http.js";
import { type Task } from "../shared/model.js";

test("recurring obligations create one dated successor and escalation recipients must be active members", async () => {
  const owner = await register(),
    other = await register();
  const { id } = await owner("documents", { draft: { title: "Facilities" } });
  const assigned = (await owner("workspace")).user.email;
  const email = randomUUID() + "@example.org";
  const invite = await owner("settings/invite", { role: "editor", email });
  await browser()("setup", {
    name: "Riley",
    email,
    key: invite.key,
    password: randomUUID(),
  });
  const task = {
    title: "Check fire alarm",
    assigned,
    due: "2028-02-28",
    interval: 1,
    escalate: [email],
  };
  const path = "documents/" + id;
  await owner(
    path + "/task",
    { ...task, escalate: [(await other("workspace")).user.email] },
    403,
  );
  await owner(path + "/task", task);
  const get = async () => (await owner("workspace")).tasks as Task[];
  const [first] = await get();
  assert.deepEqual(first.escalate, [email]);
  assert.equal(first.interval, 1);
  await Promise.all([
    owner(path + "/toggle", { id: first.id }),
    owner(path + "/toggle", { id: first.id }),
  ]);
  const tasks = await get();
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].done, true);
  assert.equal(tasks[1].due, "2028-02-29");
  assert.equal(tasks[1].interval, 1);
  assert.deepEqual(tasks[1].escalate, [email]);
  await owner(path + "/stop-repeat", { id: tasks[1].id });
  await owner(path + "/toggle", { id: tasks[1].id });
  assert.equal((await get()).length, 2);
});
