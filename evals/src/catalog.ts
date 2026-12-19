/** Reads and validates the task files in `evals/tasks`. */
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { parseTask } from './task.js';
import type { Task } from './task.js';

/** Load every `<id>.json` task in `dir`, sorted by id. Throws on the first invalid file. */
export async function loadTasks(dir: string): Promise<Task[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
  const tasks: Task[] = [];
  for (const file of files) {
    const id = basename(file, '.json');
    let value: unknown;
    try {
      value = JSON.parse(await readFile(join(dir, file), 'utf8'));
    } catch (error) {
      throw new Error(`task ${id}: not valid JSON`, { cause: error });
    }
    tasks.push(parseTask(value, id));
  }
  if (tasks.length === 0) throw new Error(`no task files found in ${dir}`);
  return tasks;
}
