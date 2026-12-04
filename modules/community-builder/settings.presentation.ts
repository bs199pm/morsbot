import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import type {Metric, Section} from './sync.js';
const red = '#ef7171', yellow = '#e8bd59', green = '#74c98c';
export const communityPresentation = (rows: {section: Section; metric: Metric}[]) => ({
  keyframes: buttonKeyframes,
  rules: [
    ...buttonPresentation,
    {selector: '.community-idle', styles: {display: 'grid'}},
    ...rows.map(row => ({selector: `#match-${row.section}`, styles: {width: `${row.metric.percent ?? 0}%`,
      'background-color': (row.metric.percent ?? 0) >= 66 ? green : (row.metric.percent ?? 0) >= 33 ? yellow : red}})),
  ],
});
