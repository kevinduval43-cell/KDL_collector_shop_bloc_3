import { createService, loadConfig, runService } from '@collector/shared';
import { catalogService } from './service.js';

await runService(await createService(catalogService, loadConfig(process.env, { PORT: 3000 })));
