/** Run the same TypeScript experiment as the regression suite without a browser or network. */
import { runnerImport } from 'vite';
const { module: experiment } = await runnerImport('./scripts/france.ts');
console.log(JSON.stringify(experiment.replayFrance(), null, 2));
