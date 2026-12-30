import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp, type BuiltApp } from '../lib/app';
import { config as realConfig, type ProjectConfig } from '../lib/config';
import { loadIdentity, type AwsIdentity } from '../lib/identity';

export const identity: AwsIdentity = loadIdentity();

/** The real settings, with any part replaced for one test. */
export function configWith(overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  return { ...realConfig, ...overrides };
}

/** The settings of a site without an address of its own: no backend, and so no /api/ path. */
export const noAddress: Partial<ProjectConfig> = {
  newsletter: { ...realConfig.newsletter, siteAddress: null },
};

/** Build the app into a throwaway folder. Nothing touches AWS or infra/cdk.out. */
export function build(overrides: Partial<ProjectConfig> = {}): BuiltApp {
  const outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'imswarnil-test-'));
  return buildApp(identity, configWith(overrides), outdir);
}

export function baselineTemplate(overrides: Partial<ProjectConfig> = {}): Template {
  return Template.fromStack(build(overrides).baseline);
}

type Resource = { Type: string; Properties: Record<string, any> } & Record<string, any>;

export function resourcesOfType(template: Template, type: string): Resource[] {
  return Object.values(template.findResources(type)) as Resource[];
}

export function onlyResource(template: Template, type: string): Resource {
  const found = resourcesOfType(template, type);
  if (found.length !== 1) throw new Error(`expected exactly one ${type}, found ${found.length}`);
  return found[0];
}

/** Statements of a policy document, whatever shape CloudFormation gives them. */
export function statements(doc: { Statement: any }): any[] {
  return Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement];
}

export function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}
