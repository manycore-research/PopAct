// Mounted component regression against the disposable benchmark workspace.
import { flushSync } from 'react-dom';
import { getLanguageSnapshot } from 'bench-renderer/i18n/locale';

export async function verifyKeyEdits(host, { pause, playFrame, changeActorKey, scene, reload }) {
  const t = getLanguageSnapshot().t;
  const actorTrack = () => scene().cinematography.objects.find(track => track.id === 'actor-0' && !track.part);
  const shot = () => scene().cinematography.shots.find(s => s.id === 'shot-0');
  const input = () => host.querySelector('.object-key-values input');
  const actorLane = () => host.querySelector('[data-ref-kind="object"][data-ref-id="actor-0"]').closest('.timeline-row').nextElementSibling;
  const actorKey = () => actorLane()
    .querySelector(`button[aria-label="${t('timeline.setMotionKeyframe')}"]`);
  const framing = () => host.querySelectorAll('.timeline-key-row')[1];
  const action = label => framing().querySelector(`button[aria-label="${t(label)}"]`);
  const navigate = key => framing().querySelector('.timeline-lane-name')
    .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const deleteSelectedKey = lane => lane.querySelector('.timeline-key[aria-pressed="true"]')
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
  const playhead = () => Number(host.querySelector('.timeline-axis').getAttribute('aria-valuenow'));
  const initialRevision = scene().revision;
  async function commit(edit) {
    const revision = scene().revision;
    flushSync(edit);
    const saved = await window.studio.getActiveScene();
    if (saved?.revision !== revision + 1) throw Error('Timeline edit did not advance revision ' + revision + ' (started at ' + initialRevision + ')');
    reload(saved);
  }
  pause(1250);
  const keyCount = actorTrack().keys.length;
  await commit(() => actorKey().click());
  if (!actorTrack().keys.some(k => k.time === 1250) || actorLane().querySelectorAll('.timeline-key').length !== keyCount + 1)
    throw Error('Character key missing after insertion');
  const updatedX = 4.25;
  if (input().disabled) throw Error('Paused key value is locked');
  await commit(() => changeActorKey(updatedX));
  if (actorTrack().keys.find(k => k.time === 1250)?.position[0] !== updatedX || input().valueAsNumber !== updatedX)
    throw Error('Edited character key value did not survive reload');
  flushSync(() => actorKey().click());
  if (!actorTrack().keys.some(k => k.time === 1250)) throw Error('Setting an existing character key removed it');
  await commit(() => deleteSelectedKey(actorLane()));
  if (actorTrack().keys.length !== keyCount || actorTrack().keys.some(k => k.time === 1250))
    throw Error('Character key survived deletion');
  await commit(() => action('timeline.setFramingKeyframe').click());
  if (!shot().framingKeys?.some(k => k.at === .5)) throw Error('Wrong camera key time');
  playFrame();
  flushSync(() => navigate('ArrowRight'));
  if (playhead() !== 1250 || action('timeline.setFramingKeyframe').disabled) throw Error('Navigation did not pause at the inserted key');
  flushSync(() => navigate('ArrowRight'));
  if (playhead() !== 2500) throw Error('Next key did not advance past the current key');
  flushSync(() => navigate('ArrowLeft'));
  if (playhead() !== 1250) throw Error('Previous key skipped the inserted key');
  flushSync(() => action('timeline.setFramingKeyframe').click());
  if (!shot().framingKeys.some(k => k.at === .5)) throw Error('Setting an existing framing key removed it');
  await commit(() => deleteSelectedKey(framing()));
  if (shot().framingKeys.some(k => k.at === .5)) throw Error('Camera key survived removal');
  return { actorTime: 1250, cameraTime: 1250, updatedX, savedRevisions: scene().revision - initialRevision };
}
