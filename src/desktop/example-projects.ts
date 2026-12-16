import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomicText } from '../runtime/project-library';
import { importProjectPackage } from '../runtime/project-package';

const examples = ['game-controller', 'drone', 'hi-fi-player'];

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export async function installExampleProjects(directory: string) {
  const receipts = join(directory, '.built-in-examples');
  await mkdir(receipts, { recursive: true });
  // Install oldest first so the default recent-first list opens with the Hi-Fi example.
  for (const example of examples) {
    const projectId = 'popact-example-' + example;
    const receipt = join(receipts, projectId);
    try {
      if (await exists(receipt)) continue;
      // The fixed ID covers a restart between saving the project and saving the receipt.
      if (!(await exists(join(directory, projectId + '.json')))) {
        const source = join(__dirname, 'example-projects', example + '.o3studio');
        await importProjectPackage(source, directory, projectId);
      }
      await writeAtomicText(receipt, '');
    } catch (error) {
      console.warn('[ExampleProjects] Could not install example', { projectId, error });
    }
  }
}
