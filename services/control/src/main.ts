import { createService, loadConfig, runService } from '@collector/shared';
import { controlService } from './service.js';

await runService(await createService(controlService, loadConfig(process.env, { PORT: 3001 })));
