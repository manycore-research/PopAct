import bundledSkillNames from '../shared/bundled-skills.json';
import { randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { productionRoutingSkillName, skillGeneration, skillName, type InstalledSkill, type SkillCopy, type SkillDocument } from '../shared/skills';
import { StudioError } from './workspace';

const yaml: { load(text: string, options: { schema: unknown }): unknown; JSON_SCHEMA: unknown } = require('js-yaml');
const description = z.string().trim().min(1).max(1024);
const indexSchema = z.object({
  local: z.array(z.object({ name: skillName, description, version: z.uuid(), enabled: z.boolean() })),
  // Optional bundled workflows can be disabled without modifying application files.
  disabledBuiltins: z.array(skillName).default([])
});
type Index = z.infer<typeof indexSchema>;

function validateImportName(name: string) {
  if (name === productionRoutingSkillName) throw new StudioError('required_skill', 'This skill name is reserved for PopAct.');
}

export async function readSkill(directory: string): Promise<SkillDocument> {
  const file = join(directory, 'SKILL.md');
  const info = await lstat(file);
  if (!info.isFile()) throw new Error('SKILL.md must be a regular file.');
  const text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = /^---[^\S\n]*\n([\s\S]*?)^---[^\S\n]*(?:\n|$)/m.exec(text);
  if (!match || match.index !== 0) throw new Error('SKILL.md: missing YAML frontmatter.');
  let data;
  try { data = yaml.load(match[1], { schema: yaml.JSON_SCHEMA }); }
  catch (error) { throw new Error('SKILL.md: ' + (error as Error).message); }
  const fields = z.object({ name: skillName, description, metadata: z.record(z.string(), z.unknown()).optional() }).safeParse(data);
  if (!fields.success) throw new Error('SKILL.md: ' + fields.error.issues.map(issue => issue.path.join('.') + ' ' + issue.message).join(', '));
  const { name, description: summary, metadata } = fields.data;
  const expectedName = basename(directory);
  if (name !== expectedName) throw new Error('SKILL.md: name must match the directory name (' + expectedName + ').');
  const instructions = text.slice(match[0].length).trim();
  if (!instructions) throw new Error('SKILL.md: instructions are empty.');
  return { name, description: summary, instructions, generation: skillGeneration.optional().parse(metadata?.generation),
    example: typeof metadata?.example === 'string' ? metadata.example : undefined };
}

export class SkillRegistry {
  private pending: Promise<unknown> = Promise.resolve();
  private constructor(private readonly directory: string, private readonly bundled: ReadonlyMap<string, SkillDocument & { directory: string }>,
    private readonly changed?: () => void) {}

  static async open(directory: string, changed?: () => void) {
    const bundled = new Map<string, SkillDocument & { directory: string }>();
    for (const name of bundledSkillNames) {
      const packageDirectory = join(__dirname, '..', 'skills', name);
      bundled.set(name, { ...await readSkill(packageDirectory), directory: packageDirectory });
    }
    return new SkillRegistry(directory, bundled, changed);
  }

  private async load(): Promise<Index> {
    try { return indexSchema.parse(JSON.parse(await readFile(join(this.directory, 'index.json'), 'utf8'))); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { local: [], disabledBuiltins: [] };
      throw error;
    }
  }

  // Serialize readers too so an update cannot retire the package they are reading.
  private run<T>(action: (index: Index) => T | Promise<T>): Promise<T> {
    const result = this.pending.then(() => this.load()).then(action);
    this.pending = result.catch(() => undefined);
    return result;
  }

  private async save(index: Index) {
    await mkdir(this.directory, { recursive: true });
    const temp = join(this.directory, randomUUID() + '.tmp');
    try {
      await writeFile(temp, JSON.stringify(index), { flag: 'wx', mode: 0o600 });
      await rename(temp, join(this.directory, 'index.json'));
      this.changed?.();
    } finally { await rm(temp, { force: true }); }
  }

  async list(view: 'effective' | 'installed' = 'effective'): Promise<InstalledSkill[]> {
    return this.run(index => {
      const items: InstalledSkill[] = index.local
        .filter(({ name }) => view === 'installed' || name !== productionRoutingSkillName)
        .map(({ name, description, enabled }) => ({ name, description, enabled, source: 'local' }));
      for (const { name, description } of this.bundled.values()) {
        if (name === productionRoutingSkillName) {
          items.push({ name, description, enabled: true, source: 'local', bundled: true, alwaysEnabled: true });
          continue;
        }
        if (view === 'installed' || !index.local.some(item => item.name === name)) {
          items.push({ name, description, enabled: !index.disabledBuiltins.includes(name), source: 'local', bundled: true });
        }
      }
      return items;
    });
  }

  read(name: string, enabledOnly: boolean, copy?: SkillCopy) {
    return this.run(async index => {
      const builtin = this.bundled.get(name);
      if (name === productionRoutingSkillName && copy !== 'imported' && builtin) return builtin;
      const local = copy === 'bundled' ? undefined : index.local.find(skill => skill.name === name);
      if (!local && copy !== 'imported' && builtin && (!enabledOnly || !index.disabledBuiltins.includes(name))) return builtin;
      if (!local || (enabledOnly && !local.enabled)) throw new StudioError('unknown_skill', 'Skill is unavailable.');
      const directory = join(this.directory, local.version, name);
      return { ...await readSkill(directory), directory };
    });
  }

  async preview(directory: string) {
    const doc = await readSkill(directory);
    validateImportName(doc.name);
    const update = await this.run(index => index.local.some(skill => skill.name === doc.name));
    return { doc, update };
  }

  install(source: string, preview: SkillDocument) {
    return this.run(async index => {
      const name = skillName.parse(preview.name);
      validateImportName(name);
      const old = index.local.find(skill => skill.name === name);
      const version = randomUUID();
      const staging = join(this.directory, version);
      await mkdir(this.directory, { recursive: true });
      await mkdir(staging);
      try {
        const target = join(staging, name);
        await cp(source, target, { recursive: true, filter: async file => {
          const stat = await lstat(file);
          if (!stat.isFile() && !stat.isDirectory()) throw new Error('Unsupported skill package entry: ' + basename(file));
          return true;
        } });
        const doc = await readSkill(target);
        if (doc.description !== preview.description || doc.instructions !== preview.instructions || doc.example !== preview.example ||
          JSON.stringify(doc.generation) !== JSON.stringify(preview.generation))
          throw new Error('SKILL.md changed. Select the skill again.');
        index.local = index.local.filter(skill => skill.name !== name);
        index.local.push({ name, description: doc.description, enabled: old?.enabled ?? true, version });
        await this.save(index);
      } catch (error) {
        await rm(staging, { recursive: true, force: true });
        throw error;
      }
      if (old) await this.discard(old.version);
    });
  }

  private async discard(version: string) {
    await rm(join(this.directory, version), { recursive: true, force: true })
      .catch(error => console.warn('Could not clean up retired skill package', error));
  }

  setEnabled(name: string, enabled: boolean, copy?: SkillCopy) {
    return this.run(async index => {
      z.boolean().parse(enabled);
      if (name === productionRoutingSkillName && copy !== 'imported') {
        if (!enabled) throw new StudioError('required_skill', 'This PopAct skill is always enabled.');
        return;
      }
      const local = copy === 'bundled' ? undefined : index.local.find(skill => skill.name === name);
      if (local) local.enabled = enabled;
      else if (copy !== 'imported' && this.bundled.has(name)) {
        index.disabledBuiltins = index.disabledBuiltins.filter(id => id !== name);
        if (!enabled) index.disabledBuiltins.push(name);
      } else throw new Error('Unknown skill.');
      await this.save(index);
    });
  }

  remove(name: string) {
    return this.run(async index => {
      const skill = index.local.find(skill => skill.name === name);
      if (!skill) throw new Error('Only local skills can be removed.');
      index.local = index.local.filter(item => item !== skill);
      await this.save(index);
      await this.discard(skill.version);
    });
  }
}
