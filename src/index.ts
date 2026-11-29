import * as xb from 'xrblocks';
import {CSPLScene} from './CSPLScene.ts';

async function start(): Promise<void> {
  const options = new xb.Options();
  options.setAppTitle('CSPL Cricket Score XR');
  options.setAppDescription(
    'চাঁদপুর সর্বমঙ্গলা প্রিমিয়ার লিগ — Live spatial cricket scoreboard & 3D pitch diorama.'
  );
  options.reticles.enabled = true;

  xb.add(new CSPLScene());
  await xb.init(options);
}

document.addEventListener('DOMContentLoaded', () => {
  void start();
});
