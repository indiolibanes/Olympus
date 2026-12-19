import { DurableObject } from 'cloudflare:workers';
import { archiveJobs } from '../src/rhea/iris/background-jobs.mjs';
import { mobileDriveConfiguration } from '../src/rhea/mcp/full-drive-config.mjs';
import { irisDriveMappings } from '../src/rhea/iris/drive-targets.mjs';
import { archiveBackgroundItem } from '../src/rhea/iris/background-drive.mjs';

export class IrisArchiveJobs extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.jobs = archiveJobs(ctx.storage, (job, ...args) => archiveBackgroundItem({
      links: mobileDriveConfiguration(env, job.sub)?.links, mappings: irisDriveMappings(env, job.sub),
    }, job, ...args));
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
