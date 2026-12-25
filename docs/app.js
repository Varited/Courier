const API_URL = "https://api.github.com/repos/Varited/Courier/releases?per_page=10";
const RELEASES_URL = "https://github.com/Varited/Courier/releases";
const REFRESH_MS = 15 * 60 * 1000;

const statusElement = document.querySelector("#status");
const latestElement = document.querySelector("#latest");
const previousElement = document.querySelector("#previous");

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Release date unavailable";

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value.toFixed(index === 0 || value >= 10 ? 0 : 1)} ${units[index]}`;
}

function assetLabel(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".msi")) return "Windows installer";
  if (lower.endsWith(".exe")) return "Windows setup";
  if (lower.endsWith(".dmg")) return "macOS disk image";
  if (lower.endsWith(".app.tar.gz")) return "macOS app";
  if (lower.endsWith(".deb")) return "Linux Debian package";
  if (lower.endsWith(".appimage")) return "Linux AppImage";
  if (lower.endsWith(".zip")) return "ZIP archive";
  return name;
}

function makeDownload(asset) {
  const item = element("li");
  const link = element("a", "download", assetLabel(asset.name));
  link.href = asset.browser_download_url;
  link.rel = "noopener";

  const size = formatBytes(asset.size);
  if (size) link.append(element("span", "asset-size", size));

  item.append(link);
  return item;
}

function makeRelease(release, isLatest) {
  const article = element("article", `release${isLatest ? " latest" : ""}`);
  const heading = element("div", "release-heading");
  const title = element(isLatest ? "h2" : "h3", "", release.name || release.tag_name);
  const meta = element(
    "p",
    "release-meta",
    `${release.prerelease ? "Pre-release · " : ""}${formatDate(release.published_at || release.created_at)}`,
  );

  heading.append(title, meta);
  article.append(heading);

  const releaseLink = element("a", "", "View release notes");
  releaseLink.href = release.html_url;
  releaseLink.rel = "noopener";
  article.append(releaseLink);

  if (release.body) {
    const note = element("div", "release-note");
    if (window.marked && window.DOMPurify) {
      const html = window.marked.parse(release.body.trim(), { gfm: true, breaks: true });
      note.innerHTML = window.DOMPurify.sanitize(html, {
        USE_PROFILES: { html: true },
      });
      note.querySelectorAll("a").forEach((link) => {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      });
    } else {
      note.textContent = release.body.trim();
    }
    article.append(note);
  }

  if (release.assets?.length) {
    const downloads = element("ul", "downloads");
    release.assets.forEach((asset) => downloads.append(makeDownload(asset)));
    article.append(downloads);
  }

  return article;
}

function render(releases) {
  latestElement.replaceChildren();
  previousElement.replaceChildren();

  if (!releases.length) {
    statusElement.className = "status";
    statusElement.textContent = "No published releases yet.";
    return;
  }

  statusElement.className = "status";
  statusElement.textContent = `Updated ${new Date().toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  })} from GitHub.`;

  latestElement.append(makeRelease(releases[0], true));

  if (releases.length > 1) {
    const heading = element("h2", "", "Previous releases");
    previousElement.append(heading);
    releases.slice(1).forEach((release) => previousElement.append(makeRelease(release, false)));
  }
}

async function loadReleases() {
  try {
    const response = await fetch(`${API_URL}&_=${Date.now()}`, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });

    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);

    const releases = await response.json();
    if (!Array.isArray(releases)) throw new Error("Unexpected GitHub response");

    render(releases.filter((release) => !release.draft));
  } catch (error) {
    statusElement.className = "status error";
    statusElement.textContent = "The latest releases could not be loaded.";

    const fallback = element("p", "fallback");
    fallback.append("View ");
    const link = element("a", "", "releases on GitHub");
    link.href = RELEASES_URL;
    fallback.append(link, ".");
    latestElement.replaceChildren(fallback);
  }
}

loadReleases();
setInterval(loadReleases, REFRESH_MS);
