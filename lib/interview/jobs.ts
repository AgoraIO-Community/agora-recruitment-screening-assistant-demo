import { z } from 'zod';
import { Parser } from 'htmlparser2';
import { boardUrl, type Job, type Posting, type Role, type Snapshot } from './contracts';
import { boundedBytes, digest } from './security';
import { inspect } from './profile';

const company = 'agora';
const endpoint = 'https://api.rippling.com/platform/api/ats/v1/board/' + company + '/jobs';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const fresh = 300_000;
const label = (s: unknown) =>
  typeof s === 'string'
    ? s
        .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
        .trim()
        .slice(0, 160)
    : '';

export function normalizeBoard(rows: unknown): Job[] {
  if (!Array.isArray(rows) || rows.length > 5000) throw Error();
  const map = new Map<string, Job>();
  for (const row of rows) {
    const id = typeof row?.uuid === 'string' ? row.uuid.toLowerCase() : '';
    const title = label(row?.name);
    const url = boardUrl + '/' + id;
    if (!uuid.test(id) || !title || row.url !== url) continue;
    const job: Job = map.get(id) ?? {
      id,
      title,
      url,
      department: label(row.department?.label),
      locations: [],
    };
    const location = label(row.workLocation?.label);
    if (location && !job.locations.includes(location) && job.locations.length < 40)
      job.locations.push(location);
    map.set(id, job);
  }
  if (rows.length && !map.size) throw Error();
  return [...map.values()]
    .map((job) => ({ ...job, locations: job.locations.sort() }))
    .sort((a, b) => a.title.localeCompare(b.title, 'en'));
}

export function description(html: unknown) {
  if (typeof html !== 'string' || html.length > 500000) throw Error();
  let text = '';
  let skip = 0;
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (
        skip ||
        ['script', 'style', 'iframe', 'template', 'svg', 'noscript'].includes(tag) ||
        'hidden' in attrs ||
        /display:\s*none|visibility:\s*hidden/i.test(attrs.style ?? '')
      )
        skip++;
      else if (/^(p|li|div|br|h[1-6])$/.test(tag)) text += '\n';
    },
    onclosetag() {
      if (skip) skip--;
    },
    ontext(value) {
      if (!skip) text += value;
    },
  });
  parser.end(html);
  text = text
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n[ \n]*/g, '\n')
    .trim();
  if (text.length < 40) throw Error();
  return inspect(text).slice(0, 12000);
}

const compensation = z
  .array(
    z
      .object({
        location: z
          .string()
          .max(160)
          .transform((v) => inspect(label(v))),
        currency: z.string().regex(/^[A-Z]{3}$/),
        frequency: z.enum(['HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR']),
        rangeStart: z.number().finite().nonnegative(),
        rangeEnd: z.number().finite().nonnegative(),
        isRemote: z.boolean(),
      })
      .refine((row) => row.rangeEnd >= row.rangeStart),
  )
  .max(100);

// Only public data enters this bounded cache. Cold instances fetch independently.
class Cache<T> {
  private saved = new Map<string, Snapshot<T>>();
  private pending = new Map<string, Promise<Snapshot<T>>>();
  get(
    key: string,
    load: () => Promise<T>,
    current: (value: T) => boolean = () => true,
  ): Promise<Snapshot<T>> {
    const old = this.saved.get(key);
    if (old && Date.now() - old.fetchedAt < fresh && current(old.data)) return Promise.resolve(old);
    const running = this.pending.get(key);
    if (running) return running;
    if (this.pending.size >= 16)
      return old ? Promise.resolve({ ...old, stale: true }) : Promise.reject(Error());
    const promise = load()
      .then((data) => {
        const entry = { data, fetchedAt: Date.now(), stale: false };
        this.saved.set(key, entry);
        if (this.saved.size > 128) this.saved.delete(this.saved.keys().next().value!);
        return entry;
      })
      .catch((error) => {
        if (!old) throw error;
        return { ...old, stale: true };
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, promise);
    return promise;
  }
}

async function read(id = '') {
  if (!/^[a-z0-9-]+$/.test(company) || (id && !uuid.test(id))) throw Error();
  const response = await fetch(endpoint + (id ? '/' + id : ''), {
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(10000),
    headers: { Accept: 'application/json' },
  });
  if (id && [404, 410].includes(response.status)) return null;
  if (!response.ok) throw Error();
  return JSON.parse((await boundedBytes(response, 2_000_000)).toString());
}

export class JobBoard {
  private list = new Cache<Job[]>();
  private details = new Cache<{ listing: string; boardAt: number; posting: Posting | null }>();
  jobs() {
    return this.list.get(company, async () => normalizeBoard(await read()));
  }
  async role(id: string): Promise<Role | null> {
    if (!uuid.test(id)) throw Error();
    const board = await this.jobs();
    const job = board.data.find((item) => item.id === id);
    if (!job) {
      if (board.stale) throw Error();
      return null;
    }
    // Refresh on a board edit but retain the entire previous version by ID on failure.
    const listing = digest(JSON.stringify(job));
    const detail = await this.details.get(
      id,
      async () => {
        const raw = await read(id);
        if (raw === null || raw.unlistedFromSearch === true)
          return { listing, boardAt: board.fetchedAt, posting: null };
        if (
          raw.uuid !== id ||
          raw.url !== job.url ||
          raw.board?.slug !== company ||
          !label(raw.name)
        )
          throw Error();
        const content = {
          ...job,
          title: label(raw.name),
          description: description(raw.description?.role),
          pay: compensation.parse(raw.payRangeDetails ?? []),
        };
        inspect([content.title, content.department, ...content.locations].join('\n'));
        return {
          listing,
          boardAt: board.fetchedAt,
          posting: { ...content, hash: digest(JSON.stringify(content)) },
        };
      },
      (entry) => entry.listing === listing,
    );
    if (!detail.data.posting) {
      if (detail.stale || board.stale) throw Error();
      return null;
    }
    const stale = board.stale || detail.stale || detail.data.listing !== listing;
    return {
      data: detail.data.posting,
      fetchedAt: Math.min(
        board.fetchedAt,
        detail.stale ? detail.data.boardAt : detail.fetchedAt,
        detail.fetchedAt,
      ),
      stale,
      availability: stale ? 'unknown' : 'listed',
    };
  }
}
const runtime = globalThis as typeof globalThis & { interviewBoard?: JobBoard };
export const board = (runtime.interviewBoard ??= new JobBoard());
