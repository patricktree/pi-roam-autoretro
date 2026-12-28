// Matt Pocock's skills as this plugin ships them: byte for byte the files of one commit of mattpocock/skills, their
// hashes in `vendor/mattpocock-skills/pin.json`, and `skills.generated.ts`, the same texts as a module for the worker.
//
//   node scripts/skills.mjs check          offline: the vendored files match the pin, the module matches the files
//   node scripts/skills.mjs verify         online: the vendored files are the pinned commit's
//   node scripts/skills.mjs update [ref]   takes the files of `ref` (main), then writes the pin and the module
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const VENDOR = join(ROOT, "vendor/mattpocock-skills");
const PIN = join(VENDOR, "pin.json");
const MODULE = join(ROOT, "skills.generated.ts");
const REPOSITORY = "mattpocock/skills";
const FILES = [
	"LICENSE",
	"skills/engineering/retro/SKILL.md",
	"skills/productivity/writing-for-agents/SKILL.md",
	"skills/productivity/writing-for-agents/SKILL-MECHANICS.md",
];

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function upstream(commit, file) {
	const answer = await fetch(`https://raw.githubusercontent.com/${REPOSITORY}/${commit}/${file}`);
	if (!answer.ok) throw new Error(`${file} at ${commit}: HTTP ${answer.status}`);
	return Buffer.from(await answer.arrayBuffer());
}

function moduleOf(commit, texts) {
	const files = FILES.filter((file) => file.endsWith(".md")).map((file) => {
		const [, , skill, ...path] = file.split("/");
		return `\t{ skill: ${JSON.stringify(skill)}, path: ${JSON.stringify(path.join("/"))}, text: ${JSON.stringify(texts.get(file).toString("utf8"))} },`;
	});
	return [
		"// Written by `npm run skills:update` from `vendor/mattpocock-skills/`. Never edit it.",
		"// Skills © 2026 Matt Pocock, MIT: `vendor/mattpocock-skills/LICENSE`.",
		"",
		"/** The commit of mattpocock/skills these texts are from. */",
		`export const SKILLS_COMMIT = ${JSON.stringify(commit)};`,
		"",
		"/** The skills' files, unmodified. */",
		"export const SKILL_FILES: readonly { readonly skill: string; readonly path: string; readonly text: string }[] = [",
		...files,
		"];",
		"",
	].join("\n");
}

async function vendored() {
	const pin = JSON.parse(await readFile(PIN, "utf8"));
	const texts = new Map();
	for (const file of FILES) texts.set(file, await readFile(join(VENDOR, file)));
	return { pin, texts };
}

const [command = "check", ref = "main"] = process.argv.slice(2);
if (command === "update") {
	const answer = await fetch(`https://api.github.com/repos/${REPOSITORY}/commits/${ref}`);
	if (!answer.ok) throw new Error(`commit ${ref}: HTTP ${answer.status}`);
	const commit = (await answer.json()).sha;
	const texts = new Map();
	for (const file of FILES) texts.set(file, await upstream(commit, file));
	for (const [file, bytes] of texts) {
		await mkdir(dirname(join(VENDOR, file)), { recursive: true });
		await writeFile(join(VENDOR, file), bytes);
	}
	const files = Object.fromEntries([...texts].map(([file, bytes]) => [file, sha256(bytes)]));
	await writeFile(PIN, `${JSON.stringify({ repository: REPOSITORY, commit, files }, null, "\t")}\n`);
	await writeFile(MODULE, moduleOf(commit, texts));
	console.log(`skills: ${REPOSITORY}@${commit}`);
} else {
	const { pin, texts } = await vendored();
	const wrong = [];
	for (const [file, bytes] of texts) {
		if (pin.files[file] !== sha256(bytes)) wrong.push(`${file} differs from pin.json`);
		if (command === "verify" && !bytes.equals(await upstream(pin.commit, file)))
			wrong.push(`${file} differs from ${REPOSITORY}@${pin.commit}`);
	}
	if ((await readFile(MODULE, "utf8")) !== moduleOf(pin.commit, texts))
		wrong.push("skills.generated.ts is not what the vendored files give");
	if (wrong.length > 0) throw new Error(`skills: ${wrong.join("; ")}`);
	console.log(`skills: unmodified, ${REPOSITORY}@${pin.commit}`);
}
