import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { platform } from '@/platform';
import type { AiProfile, ModelKind, ProviderProtocol } from '@/platform/types';
import { useT, type TFunction } from '@/i18n';
import { notify } from '@/app/notify';
import { normalizeTranslationError } from '@/translation/service';
import { TimeoutError } from '@/providers/errors';
import { suggestModelKind } from '@/providers/modelKind';
import { PROTOCOL_OPTIONS, PROVIDER_PRESETS, presetById } from '@/providers/presets';
import { Button, Field, Select, TextInput } from '@/ui/controls';
import { createProfile, useSettingsStore } from './store';

function describeError(error: unknown, t: TFunction): string {
  const normalized = normalizeTranslationError(
    error,
    new AbortController().signal,
  );
  return t(`error.${normalized.kind}`);
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function protocolLabel(t: TFunction, protocol: ProviderProtocol): string {
  return t(`settings.ai.protocol.${protocol}`);
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

interface FormState {
  name: string;
  presetId: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  model: string;
  modelKind: ModelKind;
  customInstructions: string;
}

function defaultForm(): FormState {
  const preset = PROVIDER_PRESETS[0];
  const model = preset?.suggestedModel ?? '';
  return {
    name: '',
    presetId: preset?.id ?? 'custom',
    protocol: preset?.protocol ?? 'openai-chat',
    baseUrl: preset?.baseUrl ?? '',
    model,
    modelKind: suggestModelKind(model),
    customInstructions: '',
  };
}

function formFromProfile(profile: AiProfile): FormState {
  return {
    name: profile.name,
    presetId: profile.presetId,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    model: profile.model,
    modelKind: profile.modelKind,
    customInstructions: profile.customInstructions,
  };
}

function validate(form: FormState, t: TFunction): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.name.trim()) errors.name = t('settings.ai.error.name');
  if (!form.model.trim()) errors.model = t('settings.ai.error.model');
  try {
    const url = new URL(form.baseUrl.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      errors.baseUrl = t('settings.ai.error.baseUrl');
    } else if (
      url.protocol === 'http:' &&
      !['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)
    ) {
      errors.baseUrl = t('settings.ai.error.baseUrlHttps');
    }
  } catch {
    errors.baseUrl = t('settings.ai.error.baseUrl');
  }
  return errors;
}

function ProfileForm({
  initial,
  onClose,
}: {
  initial: AiProfile | null;
  onClose: () => void;
}) {
  const t = useT();
  const addProfile = useSettingsStore((state) => state.addProfile);
  const updateProfile = useSettingsStore((state) => state.updateProfile);
  const removeProfile = useSettingsStore((state) => state.removeProfile);
  const setActiveProfile = useSettingsStore((state) => state.setActiveProfile);

  const [form, setForm] = useState<FormState>(() =>
    initial ? formFromProfile(initial) : defaultForm(),
  );
  // The kind is suggested from the model id until the user picks one; after
  // that the explicit choice sticks, even when the model field changes.
  const [kindTouched, setKindTouched] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [keyHint, setKeyHint] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<'models' | 'test' | null>(null);
  const [testSuccess, setTestSuccess] = useState<string | null>(null);
  const [testFailure, setTestFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!initial) return;
    let cancelled = false;
    void platform.secrets.hint(initial.id).then((hint) => {
      if (!cancelled) setKeyHint(hint);
    });
    return () => {
      cancelled = true;
    };
  }, [initial]);

  const patch = (changes: Partial<FormState>) => {
    setForm((previous) => ({ ...previous, ...changes }));
  };

  const patchModel = (model: string) => {
    setForm((previous) => ({
      ...previous,
      model,
      modelKind: kindTouched ? previous.modelKind : suggestModelKind(model),
    }));
  };

  const applyPreset = (presetId: string) => {
    const preset = presetById(presetId);
    if (!preset) return;
    setForm((previous) => {
      const model = preset.suggestedModel || previous.model;
      return {
        ...previous,
        presetId,
        protocol: preset.protocol,
        baseUrl: preset.baseUrl,
        model,
        modelKind: kindTouched ? previous.modelKind : suggestModelKind(model),
        name:
          previous.name.trim().length === 0 || previous.name === previous.presetId
            ? preset.label
            : previous.name,
      };
    });
  };

  const draftProfile = (): AiProfile => ({
    id: initial?.id ?? 'draft',
    name: form.name.trim(),
    presetId: form.presetId,
    protocol: form.protocol,
    baseUrl: form.baseUrl.trim(),
    model: form.model.trim(),
    modelKind: form.modelKind,
    customInstructions: form.customInstructions,
    createdAt: initial?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  });

  const ensureValid = (): boolean => {
    const nextErrors = validate(form, t);
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  /**
   * Provides the typed key to the main process for actions that run before the
   * profile is saved. A temporary key for a brand-new profile is removed again
   * so it cannot leak into storage under the draft id.
   */
  const withDraftKey = async <T,>(action: () => Promise<T>): Promise<T> => {
    const draft = draftProfile();
    const typedKey = apiKey.trim();
    const shouldClear = !initial && typedKey.length > 0;
    if (typedKey) {
      await platform.secrets.setKey(draft.id, typedKey);
    }
    try {
      return await action();
    } finally {
      if (shouldClear) {
        await platform.secrets.clear(draft.id);
      }
    }
  };

  const onFetchModels = async () => {
    if (!ensureValid()) return;
    setBusy('models');
    setTestFailure(null);
    setTestSuccess(null);
    try {
      const list = await withDraftKey(() =>
        withTimeout(
          platform.ai.listModels(draftProfile()),
          15_000,
          'Model list request timed out',
        ),
      );
      setModels(list);
      if (list.length > 0 && !list.includes(form.model)) {
        patch({ model: list[0] ?? form.model });
      }
    } catch (error) {
      setTestFailure(describeError(error, t));
    } finally {
      setBusy(null);
    }
  };

  const onTest = async () => {
    if (!ensureValid()) return;
    setBusy('test');
    setTestFailure(null);
    setTestSuccess(null);
    try {
      const result = await withDraftKey(() =>
        withTimeout(
          platform.ai.testConnection(draftProfile()),
          20_000,
          'Connection test timed out',
        ),
      );
      setTestSuccess(
        t('settings.ai.testOk', {
          latency: result.latencyMs,
          model: result.model,
        }),
      );
    } catch (error) {
      setTestFailure(t('settings.ai.testFail', { message: describeError(error, t) }));
    } finally {
      setBusy(null);
    }
  };

  const onSave = async () => {
    if (!ensureValid()) return;
    if (initial) {
      updateProfile(initial.id, {
        name: form.name.trim(),
        presetId: form.presetId,
        protocol: form.protocol,
        baseUrl: form.baseUrl.trim(),
        model: form.model.trim(),
        modelKind: form.modelKind,
        customInstructions: form.customInstructions,
      });
      if (apiKey.trim()) {
        await platform.secrets.setKey(initial.id, apiKey.trim());
      }
    } else {
      const profile = createProfile({
        name: form.name.trim(),
        presetId: form.presetId,
        protocol: form.protocol,
        baseUrl: form.baseUrl.trim(),
        model: form.model.trim(),
        modelKind: form.modelKind,
        customInstructions: form.customInstructions,
      });
      addProfile(profile);
      setActiveProfile(profile.id);
      if (apiKey.trim()) {
        await platform.secrets.setKey(profile.id, apiKey.trim());
      }
    }
    notify('settings.ai.saved');
    onClose();
  };

  const onDelete = () => {
    if (!initial) return;
    if (!window.confirm(t('settings.ai.deleteConfirm', { name: initial.name }))) {
      return;
    }
    removeProfile(initial.id);
    void platform.secrets.clear(initial.id);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-6">
      <div className="flex max-h-[88vh] w-[620px] flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-panel">
        <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-2.5">
          <h3 className="text-[13.5px] font-medium text-ink">
            {initial ? t('settings.ai.editTitle') : t('settings.ai.addTitle')}
          </h3>
          <button
            type="button"
            className="rounded-sm p-1 text-ink-3 hover:bg-surface-2 hover:text-ink"
            onClick={onClose}
            aria-label={t('common.close')}
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('settings.ai.field.name')} error={errors.name}>
              <TextInput
                value={form.name}
                onChange={(event) => patch({ name: event.target.value })}
                placeholder="DeepSeek"
              />
            </Field>
            <Field label={t('settings.ai.field.preset')}>
              <Select
                value={form.presetId}
                onChange={(event) => applyPreset(event.target.value)}
              >
                {PROVIDER_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('settings.ai.field.protocol')}>
              <Select
                value={form.protocol}
                onChange={(event) =>
                  patch({ protocol: event.target.value as ProviderProtocol })
                }
              >
                {PROTOCOL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('settings.ai.field.baseUrl')} error={errors.baseUrl}>
              <TextInput
                value={form.baseUrl}
                onChange={(event) => patch({ baseUrl: event.target.value })}
                placeholder="https://api.deepseek.com/v1"
                spellCheck={false}
              />
            </Field>
          </div>

          <Field label={t('settings.ai.field.model')} error={errors.model}>
            <div className="flex items-center gap-2">
              {models && models.length > 0 ? (
                <Select
                  value={models.includes(form.model) ? form.model : ''}
                  onChange={(event) => {
                    if (event.target.value) patchModel(event.target.value);
                  }}
                >
                  <option value="">{t('settings.ai.modelPick')}</option>
                  {models.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </Select>
              ) : null}
              <TextInput
                value={form.model}
                onChange={(event) => patchModel(event.target.value)}
                placeholder={t('settings.ai.modelPlaceholder')}
                spellCheck={false}
              />
              <Button
                variant="secondary"
                className="shrink-0"
                onClick={() => void onFetchModels()}
                disabled={busy !== null}
              >
                {busy === 'models' ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <RefreshCw size={12} />
                )}
                {busy === 'models'
                  ? t('settings.ai.fetching')
                  : t('settings.ai.fetchModels')}
              </Button>
            </div>
          </Field>

          <Field
            label={t('settings.ai.field.modelKind')}
            hint={t('settings.ai.modelKind.hint')}
          >
            <Select
              value={form.modelKind}
              onChange={(event) => {
                setKindTouched(true);
                patch({ modelKind: event.target.value as ModelKind });
              }}
            >
              <option value="general">
                {t('settings.ai.modelKind.general')}
              </option>
              <option value="translation">
                {t('settings.ai.modelKind.translation')}
              </option>
            </Select>
          </Field>

          <Field
            label={t('settings.ai.field.key')}
            hint={
              keyHint
                ? t('settings.ai.keySaved', { hint: keyHint })
                : initial
                  ? t('settings.ai.noKey')
                  : t('settings.ai.keyNote')
            }
          >
            <div className="flex items-center gap-2">
              <KeyRound size={13} className="shrink-0 text-ink-3" />
              <TextInput
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={t('settings.ai.field.keyPlaceholder')}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </Field>

          <Field
            label={t('settings.ai.field.instructions')}
          >
            <textarea
              value={form.customInstructions}
              onChange={(event) => patch({ customInstructions: event.target.value })}
              placeholder={t('settings.ai.field.instructionsPlaceholder')}
              rows={3}
              className="w-full resize-y rounded-sm border border-line bg-surface px-2 py-1.5 text-[12px] text-ink outline-none placeholder:text-ink-3 focus:border-accent"
            />
          </Field>

          {testSuccess ? (
            <div className="flex items-center gap-1.5 rounded-sm bg-ok-soft px-2 py-1.5 text-[11.5px] text-ok">
              <CheckCircle2 size={13} />
              {testSuccess}
            </div>
          ) : null}
          {testFailure ? (
            <div className="rounded-sm bg-danger-soft px-2 py-1.5 text-[11.5px] text-danger">
              {testFailure}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-2.5">
          {initial ? (
            <Button variant="ghost" onClick={onDelete}>
              <Trash2 size={12} />
              {t('settings.ai.delete')}
            </Button>
          ) : null}
          <div className="flex-1" />
          <Button
            variant="secondary"
            onClick={() => void onTest()}
            disabled={busy !== null}
          >
            {busy === 'test' ? (
              <Loader2 size={12} className="animate-spin" />
            ) : null}
            {busy === 'test' ? t('settings.ai.testing') : t('settings.ai.test')}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t('settings.ai.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void onSave()}>
            {t('settings.ai.save')}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function AiSettings() {
  const t = useT();
  const profiles = useSettingsStore((state) => state.profiles);
  const activeProfileId = useSettingsStore((state) => state.activeProfileId);
  const setActiveProfile = useSettingsStore((state) => state.setActiveProfile);
  const [editing, setEditing] = useState<AiProfile | 'new' | null>(null);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-medium text-ink">{t('settings.ai.title')}</h2>
          <p className="mt-1 text-[11.5px] text-ink-3">{t('settings.ai.subtitle')}</p>
        </div>
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus size={12} />
          {t('settings.ai.add')}
        </Button>
      </div>

      {profiles.length === 0 ? (
        <div className="rounded-md border border-dashed border-line-strong bg-surface px-4 py-8 text-center text-[12px] text-ink-3">
          {t('settings.ai.empty')}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {profiles.map((profile) => {
            const active = profile.id === activeProfileId;
            return (
              <div
                key={profile.id}
                className="flex items-center gap-3 rounded-md border border-line bg-surface px-3 py-2.5"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-ink">
                      {profile.name}
                    </span>
                    {active ? (
                      <span className="rounded-sm bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                        {t('settings.ai.active')}
                      </span>
                    ) : null}
                  </div>
                  <span className="truncate text-[11px] text-ink-3">
                    {protocolLabel(t, profile.protocol)} · {hostOf(profile.baseUrl)} ·{' '}
                    {profile.model}
                    {profile.modelKind === 'translation'
                      ? ` · ${t('settings.ai.translationOnly')}`
                      : ''}
                  </span>
                </div>
                {!active ? (
                  <Button
                    variant="ghost"
                    onClick={() => setActiveProfile(profile.id)}
                  >
                    {t('settings.ai.setActive')}
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => setEditing(profile)}>
                  <Pencil size={11} />
                  {t('settings.ai.edit')}
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {editing ? (
        <ProfileForm
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
