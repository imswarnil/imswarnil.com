/**
 * The five tags every resource carries (docs/brief.md section 7):
 * Project, Stage, Component, ManagedBy=cdk, DataClass.
 */
import { Tags } from 'aws-cdk-lib';
import type { IConstruct } from 'constructs';
import { config, type DataClass, type StageTag } from './config';

export interface TagSet {
  readonly stage: StageTag;
  readonly component: string;
  readonly dataClass: DataClass;
}

export const REQUIRED_TAGS = ['Project', 'Stage', 'Component', 'ManagedBy', 'DataClass'] as const;

/** Tag a stack or any construct. A tag set on an inner construct wins over the stack's. */
export function applyTags(scope: IConstruct, tags: TagSet): void {
  const t = Tags.of(scope);
  t.add('Project', config.name);
  t.add('Stage', tags.stage);
  t.add('Component', tags.component);
  t.add('ManagedBy', 'cdk');
  t.add('DataClass', tags.dataClass);
}

/** Change only the data class of one construct inside an already tagged stack. */
export function setDataClass(scope: IConstruct, dataClass: DataClass): void {
  Tags.of(scope).add('DataClass', dataClass);
}
