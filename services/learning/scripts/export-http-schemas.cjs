// Run after building both services. Contract artifact is public input only.
const { zodToJsonSchema } = require("zod-to-json-schema");
const { writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const learning = require("../dist/http.controller");
const crew = require("../../crew-dispatch/dist/http.controller");
const groups = {
  Learning: [
    "catalogCommand",
    "progressCommand",
    "assessmentDefinition",
    "answers",
    "attemptStart",
    "badgeIssue",
    "badgeRevocation",
  ],
  Crew: ["groupCommand", "staffingCommand", "assignmentInput"],
};
const definitions = {};
for (const [group, names] of Object.entries(groups))
  for (const name of names)
    definitions[group + name] = zodToJsonSchema(
      (group === "Learning" ? learning : crew)[name],
      { $refStrategy: "none" },
    );
writeFileSync(
  resolve(__dirname, "../../../docs/api/member4-http-inputs-v1.schema.json"),
  JSON.stringify(
    {
      $schema: "http://json-schema.org/draft-07/schema#",
      title:
        "Member 4 mounted HTTP inputs v1; authority not supplied by payload",
      definitions,
    },
    null,
    2,
  ) + "\n",
);
