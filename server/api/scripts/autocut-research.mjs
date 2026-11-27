import { readFile, mkdir, writeFile } from "node:fs/promises";
const root = "../../docs/worklogs/autocut";
const repos = JSON.parse(await readFile(root + "/repositories.json", "utf8"));
const paths = {
  "modelscope/FunClip": [
    "README.md",
    "LICENSE",
    "requirements.txt",
    "funclip/videoclipper.py",
  ],
  "Breakthrough/PySceneDetect": [
    "README.md",
    "LICENSE",
    "pyproject.toml",
    "scenedetect/__init__.py",
  ],
  "WyattBlue/auto-editor": [
    "README.md",
    "LICENSE",
    "pyproject.toml",
    "src/license.nim",
  ],
  "artbyjazi/autoclip": [
    "README.md",
    "LICENSE",
    "pyproject.toml",
    "backend/autoclip/pyproject.toml",
  ],
  "FireRedTeam/FireRed-OpenStoryline": [
    "README.md",
    "LICENSE",
    "pyproject.toml",
    "requirements.txt",
  ],
  "0xsline/OpenChatCut": ["README.md", "LICENSE", "package.json"],
  "m-bain/whisperX": [
    "README.md",
    "LICENSE",
    "pyproject.toml",
    "whisperx/asr.py",
  ],
};
for (const repo of repos) {
  const dir = root + "/sources/" + repo.repository.replace("/", "--");
  await mkdir(dir, { recursive: true });
  const results = await Promise.all(
    paths[repo.repository].map(async (path) => {
      try {
        const url = `https://raw.githubusercontent.com/${repo.repository}/${repo.sha}/${path}`;
        const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) return { path, status: r.status };
        const body = await r.text();
        await writeFile(dir + "/" + path.replaceAll("/", "--"), body);
        return { path, status: 200, bytes: Buffer.byteLength(body), url };
      } catch {
        return { path, status: "unavailable" };
      }
    }),
  );
  await writeFile(dir + "/index.json", JSON.stringify(results, null, 2));
  console.log(
    repo.repository,
    results.map((r) => `${r.path}:${r.status}`).join(" "),
  );
}
