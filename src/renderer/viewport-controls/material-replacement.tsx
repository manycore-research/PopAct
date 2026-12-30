import { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import { maxDecalPngBytes, type ModelObject, type ModelPart, type PartDecal } from '../../shared/modeling';

export function MaterialReplacement({ models, part, close, apply }: {
  models: ModelObject[]; part: ModelPart; close(): void; apply(part: ModelPart): void;
}) {
  const { t } = useLanguage();
  const [color, setColor] = useState(part.color);
  const [decal, setDecal] = useState(part.decal);
  const [imageStatus, setImageStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const latestImage = useRef(0);
  const geometry = part.geometry;
  const canApplyDecal = geometry.kind === 'cad-panel' || (geometry.kind === 'primitive' && geometry.form === 'box');

  async function selectDecal(file: File) {
    const request = ++latestImage.current;
    setImageStatus('loading');
    try {
      if (file.size > maxDecalPngBytes || file.type !== 'image/png') throw new Error('Invalid decal file');
      const bitmap = await createImageBitmap(file);
      const { width, height } = bitmap;
      bitmap.close();
      if (width * height > 2048 * 2048) throw new Error('Decal is too large');
      const png = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      if (request !== latestImage.current) return;
      const panelWidth = geometry.kind === 'cad-panel' ? geometry.recipe.width / 1000 : geometry.kind === 'primitive' ? geometry.size[0] : 1;
      const panelHeight = geometry.kind === 'cad-panel' ? geometry.recipe.height / 1000 : geometry.kind === 'primitive' ? geometry.size[1] : 1;
      const w = Math.min(panelWidth * .45, panelHeight * .45 * width / height);
      setDecal(previous => ({ center: [0, 0], size: [w, w * height / width], rotation: 0, ...previous, png }));
      setImageStatus('idle');
    } catch {
      if (request === latestImage.current) setImageStatus('failed');
    }
  }

  function setDecalValue(field: 'center' | 'size', index: 0 | 1, value: number) {
    setDecal(previous => {
      if (!previous) return previous;
      const pair = [...previous[field]] as PartDecal['center'];
      pair[index] = value;
      return { ...previous, [field]: pair };
    });
  }
  const [surface, setSurface] = useState(part.material);
  const [intensity, setIntensity] = useState(String(part.material?.emission?.intensity ?? 0));
  const strength = Number(intensity);
  const validStrength = intensity.trim() !== '' && Number.isFinite(strength) && strength >= 0 && strength <= 10000;
  const emissionColor = surface?.emission?.color ?? color;
  function setEmission(emittedColor: string, multiplier: number) {
    setSurface({ roughness: 0.81, metalness: 0, ...surface, emission: { color: emittedColor, intensity: multiplier } });
  }
  const choices = new Map<string, ModelPart>();
  for (const model of models) for (const source of model.parts) {
    const signature = JSON.stringify([source.color, source.material]);
    if (!choices.has(signature)) choices.set(signature, source);
  }
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent><DialogTitle>{t('viewport.replaceMaterial')}</DialogTitle>
      <select aria-label={t('viewport.replaceMaterial')} value={JSON.stringify([color, surface])}
        onChange={event => {
          const selection = choices.get(event.target.value);
          if (selection) {
            setColor(selection.color);
            setSurface(selection.material);
            setIntensity(String(selection.material?.emission?.intensity ?? 0));
          }
        }}>
        {!choices.has(JSON.stringify([color, surface])) && <option value={JSON.stringify([color, surface])}>{color}</option>}
        {Array.from(choices, ([id, source]) => <option key={id} value={id}>{source.key} · {source.color}</option>)}
      </select>
      <input type="color" value={color} aria-label={t('viewport.materialColor')} onChange={event => setColor(event.target.value)}/>
      <label className="flex items-center justify-between gap-3">{t('viewport.emissionColor')}
        <input type="color" value={emissionColor} onChange={event => setEmission(event.target.value, surface?.emission?.intensity ?? 0)}/>
      </label>
      <label className="flex items-center justify-between gap-3">{t('viewport.emissionIntensity')}
        <input className="w-24" type="number" min="0" max="10000" step="any" value={intensity} onChange={event => {
          setIntensity(event.target.value);
          if (event.target.value !== '' && event.target.validity.valid) setEmission(emissionColor, event.target.valueAsNumber);
        }}/>
      </label>
      {canApplyDecal && <fieldset className="grid gap-2">
        <legend>{t('viewport.decal')}</legend>
        <input type="file" accept="image/png,.png" aria-label={t('viewport.decalImage')} onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file) void selectDecal(file);
          event.currentTarget.value = '';
        }} />
        {imageStatus === 'failed' && <p role="alert">{t('viewport.decalInvalid')}</p>}
        {decal && <>
          <div className="grid grid-cols-2 gap-2">
            {([
              ['center', 0, 'viewport.decalX'], ['center', 1, 'viewport.decalY'],
              ['size', 0, 'viewport.decalWidth'], ['size', 1, 'viewport.decalHeight']
            ] as const).map(([field, index, key]) => <label key={key}>{t(key)}
              <input className="block w-full" type="number" step="any" value={decal[field][index]}
                min={field === 'size' ? 0 : -10000} max={10000} onChange={event => {
                  if (event.target.validity.valid && Number.isFinite(event.target.valueAsNumber))
                    setDecalValue(field, index, event.target.valueAsNumber);
                }} />
            </label>)}
            <label>{t('viewport.decalRotation')}
              <input className="block w-full" type="number" step="any" min={-360} max={360} value={decal.rotation} onChange={event => {
                const value = event.target.valueAsNumber;
                if (event.target.validity.valid && Number.isFinite(value)) setDecal({ ...decal, rotation: value });
              }} />
            </label>
          </div>
          <Button variant="outline" onClick={() => {
            latestImage.current++;
            setImageStatus('idle');
            setDecal(undefined);
          }}>{t('viewport.decalRemove')}</Button>
        </>}
      </fieldset>}
      <DialogFooter><Button disabled={!validStrength || imageStatus === 'loading' || !!decal?.size.some(value => value <= 0)}
        onClick={() => apply({ ...part, color, material: surface, decal })}>{t('viewport.replaceMaterial')}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

interface MaterialChoice {
  id: string;
  name: string;
  color: string;
}

export function GlbMaterialReplacement({ choices, initial, close, apply }: {
  choices: MaterialChoice[]; initial: MaterialChoice; close(): void; apply(id: string, color: string): void;
}) {
  const { t } = useLanguage();
  const [id, setId] = useState(initial.id);
  const [color, setColor] = useState(initial.color);
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent><DialogTitle>{t('viewport.replaceMaterial')}</DialogTitle>
      <select aria-label={t('viewport.replaceMaterial')} value={id} onChange={event => {
        const choice = choices.find(item => item.id === event.target.value);
        if (choice) { setId(choice.id); setColor(choice.color); }
      }}>
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name} · {choice.color}</option>)}
      </select>
      <input type="color" value={color} aria-label={t('viewport.materialColor')} onChange={event => setColor(event.target.value)}/>
      <DialogFooter><Button onClick={() => apply(id, color)}>{t('viewport.replaceMaterial')}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
