import type { EngineeringMission } from '../types/engineeringAgent';
import type { MissionTimelineViewModel } from './mission/MissionTimeline';
import { toMissionTimelineViewModel } from './EngineeringMissionTimelineAdapter';

export interface MissionTimelineHost {
  showMissionTimeline(model: MissionTimelineViewModel): number;
}

export interface EngineeringMissionSource {
  getCurrentMission(): EngineeringMission | undefined;
}

export class MissionTimelinePublisher {
  constructor(
    private readonly host: MissionTimelineHost,
    private readonly source: EngineeringMissionSource
  ) {}

  publish(): number {
    return this.host.showMissionTimeline(toMissionTimelineViewModel(this.source.getCurrentMission()));
  }
}
