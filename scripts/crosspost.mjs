import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const POSTS_DIR = path.join(ROOT, 'posts');
const STATE_PATH = path.join(ROOT, 'sync-state.json');

const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';
const BLUESKY_HANDLE = process.env.BLUESKY_HANDLE || '';
const BLUESKY_APP_PASSWORD = process.env.BLUESKY_APP_PASSWORD || '';

function slugify(folderName) {
  return (
    folderName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'post'
  );
}

function fmtShortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function loadPosts() {
  if (!fs.existsSync(POSTS_DIR)) return [];
  const entries = fs.readdirSync(POSTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const usedSlugs = new Set();
  const posts = [];

  for (const dir of entries) {
    const folderName = dir.name;
    const postDir = path.join(POSTS_DIR, folderName);
    const files = fs.readdirSync(postDir);
    const readme = files.find((f) => /^readme(\.(md|markdown))?$/i.test(f));
    if (!readme) continue;

    const raw = fs.readFileSync(path.join(postDir, readme), 'utf8');
    let dateIso = null;
    const dm = raw.match(/<!--\s*date:\s*([^\s>]+)\s*-->/i);
    if (dm) {
      dateIso = dm[1];
    } else {
      const pm = folderName.match(/^(\d{2})(\d{2})(\d{2})\b/);
      dateIso = pm ? `20${pm[1]}-${pm[2]}-${pm[3]}T12:00:00Z` : new Date().toISOString();
    }

    let md = raw.replace(/<!--\s*date:[\s\S]*?-->\s*/i, '').trim();
    let title = folderName.replace(/^\d{6}\s*-\s*/, '').trim();
    const h1 = md.match(/^#\s+(.+?)\s*(?:\r?\n|$)/);
    if (h1) {
      title = h1[1].trim();
      md = md.slice(h1[0].length).trim();
    }

    const bodyText = md
      .replace(/^!\[[^\]]*\]\([^)]+\)\s*$/gm, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`>#]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    let baseSlug = slugify(folderName);
    let slug = baseSlug;
    let n = 2;
    while (usedSlugs.has(slug)) slug = `${baseSlug}-${n++}`;
    usedSlugs.add(slug);

    posts.push({
      folderName,
      slug,
      title,
      date: dateIso,
      excerpt: bodyText.slice(0, 220),
      url: `https://jrucs.com/feed/${slug}`,
    });
  }

  posts.sort((a, b) => a.date.localeCompare(b.date));
  return posts;
}

function makeBlueskyText(p) {
  const maxTotal = 295;
  const avail = maxTotal - p.url.length - 2;
  const combined = p.excerpt && !p.excerpt.toLowerCase().startsWith(p.title.toLowerCase())
    ? `${p.title}\n\n${p.excerpt}`
    : p.excerpt && p.excerpt.length > p.title.length
      ? p.excerpt
      : p.title;
  const body = combined.length > avail ? combined.slice(0, avail - 1).trimEnd() + '…' : combined;
  return `${body}\n\n${p.url}`;
}

async function postToDiscord(post) {
  const dateLabel = fmtShortDate(post.date);
  const content = `**${post.title}**${dateLabel ? ` (${dateLabel})` : ''}${post.excerpt ? `\n${post.excerpt}` : ''}\n${post.url}`;
  const res = await fetch(`${DISCORD_WEBHOOK_URL}?wait=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
  if (!res.ok) throw new Error(`Discord HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.id ? `discord-message:${data.id}` : 'posted';
}

async function createBlueskySession() {
  const res = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: BLUESKY_HANDLE,
      password: BLUESKY_APP_PASSWORD,
    }),
  });
  if (!res.ok) throw new Error(`Bluesky auth HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function postToBluesky(session, post) {
  const text = makeBlueskyText(post);
  const encoder = new TextEncoder();
  const urlStart = encoder.encode(text.slice(0, text.lastIndexOf(post.url))).length;
  const urlEnd = urlStart + encoder.encode(post.url).length;

  const record = {
    $type: 'app.bsky.feed.post',
    text,
    createdAt: new Date().toISOString(),
    facets: [
      {
        index: { byteStart: urlStart, byteEnd: urlEnd },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: post.url }],
      },
    ],
  };

  const res = await fetch('https://bsky.social/xrpc/com.atproto.repo.createRecord', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessJwt}`,
    },
    body: JSON.stringify({
      repo: session.did,
      collection: 'app.bsky.feed.post',
      record,
    }),
  });
  if (!res.ok) throw new Error(`Bluesky post HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.uri || 'posted';
}

async function main() {
  const state = fs.existsSync(STATE_PATH)
    ? JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))
    : { updatedAt: new Date().toISOString(), accounts: {}, posts: {} };

  const posts = loadPosts();
  let changed = false;

  for (const p of posts) {
    if (!state.posts[p.folderName]) {
      state.posts[p.folderName] = {
        slug: p.slug,
        url: p.url,
        platforms: {
          facebook: null,
          reddit: null,
          bluesky: null,
          discord: null,
          pinterest: null,
          itchio: null,
          youtube: null,
        },
      };
      changed = true;
    }
  }

  if (DISCORD_WEBHOOK_URL) {
    for (const p of posts) {
      const entry = state.posts[p.folderName];
      if (entry.platforms.discord) continue;
      const result = await postToDiscord(p);
      entry.platforms.discord = result;
      changed = true;
      console.log(`[discord] Posted: ${p.folderName}`);
      await new Promise((r) => setTimeout(r, 1200));
    }
  } else {
    console.log('[discord] DISCORD_WEBHOOK_URL not set; skipping.');
  }

  if (BLUESKY_HANDLE && BLUESKY_APP_PASSWORD) {
    const unsynced = posts.filter((p) => !state.posts[p.folderName].platforms.bluesky);
    if (unsynced.length > 0) {
      const session = await createBlueskySession();
      for (const p of unsynced) {
        const uri = await postToBluesky(session, p);
        state.posts[p.folderName].platforms.bluesky = uri;
        changed = true;
        console.log(`[bluesky] Posted: ${p.folderName} -> ${uri}`);
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
  } else {
    console.log('[bluesky] BLUESKY_HANDLE / BLUESKY_APP_PASSWORD not set; skipping.');
  }

  if (changed) {
    state.updatedAt = new Date().toISOString();
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
    console.log('Updated sync-state.json.');
  } else {
    console.log('No sync-state.json changes.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
