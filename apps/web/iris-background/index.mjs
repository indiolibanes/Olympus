import { DurableObject } from 'cloudflare:workers';
import { archiveJobs } from '../src/rhea/iris/background-jobs.mjs';
import { mobileDriveConfiguration } from '../src/rhea/mcp/full-drive-config.mjs';
import { irisDriveMappings } from '../src/rhea/iris/drive-targets.mjs';
import { archiveBackgroundItem, orderBackgroundArtist } from '../src/rhea/iris/background-drive.mjs';

export class IrisArchiveJobs extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const config = job => ({
      links: mobileDriveConfiguration(env)?.links, mappings: irisDriveMappings(env, job.sub),
    });
    this.jobs = archiveJobs(ctx.storage,
      (job, ...args) => archiveBackgroundItem(config(job), job, ...args),
      (job, ...args) => orderBackgroundArtist(config(job), job, ...args));
  }

  async fetch(request) {
    const input = await request.json();
    return this.jobs.request(new URL(request.url).pathname.slice(1), input);
  }

  async alarm() {
    await this.jobs.alarm();
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };
