import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import HostRoomSettingsSection from './HostRoomSettingsSection.vue';
import { GridBackgroundError, processGridBackgroundFile } from '@/utils/gridBackgroundImage';
import { NotesTemplateError, processNotesTemplateFile } from '@/utils/notesTemplateFile';

vi.mock('@/utils/gridBackgroundImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/gridBackgroundImage')>();
  return { ...actual, processGridBackgroundFile: vi.fn() };
});

vi.mock('@/utils/notesTemplateFile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/notesTemplateFile')>();
  return { ...actual, processNotesTemplateFile: vi.fn() };
});

function fileInput(wrapper: Awaited<ReturnType<typeof mountWithApp>>['wrapper'], index = 0) {
  return wrapper.findAll('input[type="file"]')[index]!;
}

function setInputFiles(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, 'files', {
    value: files,
    configurable: true,
  });
}

describe('HostRoomSettingsSection', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.hostSettingsSessionId = 'room-1';
  });

  it('uploads and syncs a grid background', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) }));
    vi.mocked(processGridBackgroundFile).mockResolvedValue('data:image/jpeg;base64,wall');
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const file = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [file]);
    await fileInput(wrapper).trigger('change');
    await flushPromises();
    const features = useSessionFeaturesStore();
    expect(features.gridBackgroundUrl).toBe('data:image/jpeg;base64,wall');
    expect(cmdSpy).toHaveBeenCalledWith('room', expect.stringContaining('reload'));
    expect(wrapper.find('.preview').exists()).toBe(true);
    vi.unstubAllGlobals();
    wrapper.unmount();
  });

  it('downscales background to XMPP sync budget when persistence fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const huge = `data:image/webp;base64,${'a'.repeat(500_000)}`;
    vi.mocked(processGridBackgroundFile)
      .mockResolvedValueOnce(huge)
      .mockResolvedValueOnce('data:image/webp;base64,compact');
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const file = new File(['img'], 'bg.png', { type: 'image/png' });
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [file]);
    await fileInput(wrapper).trigger('change');
    await flushPromises();
    expect(useSessionFeaturesStore().gridBackgroundUrl).toBe('data:image/webp;base64,compact');
    expect(cmdSpy).toHaveBeenCalledWith('room', expect.stringContaining('begin'));
    vi.unstubAllGlobals();
    wrapper.unmount();
  });

  it('restores prior background when fallback compact encode fails and ignores stale overlapping uploads', async () => {
    const features = useSessionFeaturesStore();
    features.gridBackgroundUrl = 'data:image/png;base64,previous';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const huge = `data:image/webp;base64,${'a'.repeat(500_000)}`;
    vi.mocked(processGridBackgroundFile)
      .mockResolvedValueOnce(huge)
      .mockRejectedValueOnce(new GridBackgroundError('Still too large'));
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const file = new File(['img'], 'bg.png', { type: 'image/png' });
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [file]);
    await fileInput(wrapper).trigger('change');
    await flushPromises();
    expect(features.gridBackgroundUrl).toBe('data:image/png;base64,previous');
    expect(wrapper.find('.error').text()).toBe('Still too large');

    // Overlapping upload: older upload finishes after newer upload and is ignored
    let resolveFirst!: (val: string) => void;
    vi.mocked(processGridBackgroundFile)
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce('data:image/webp;base64,newer');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) }));

    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [new File(['1'], 'first.png', { type: 'image/png' })]);
    fileInput(wrapper).element.dispatchEvent(new Event('change'));
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [new File(['2'], 'second.png', { type: 'image/png' })]);
    fileInput(wrapper).element.dispatchEvent(new Event('change'));
    await flushPromises();
    expect(features.gridBackgroundUrl).toBe('data:image/webp;base64,newer');

    resolveFirst('data:image/webp;base64,older');
    await flushPromises();
    expect(features.gridBackgroundUrl).toBe('data:image/webp;base64,newer');

    // Overlapping upload that finishes setGridBackgroundUrl late or rejects late is also ignored
    let resolveSettle!: () => void;
    vi.mocked(processGridBackgroundFile)
      .mockResolvedValueOnce('data:image/webp;base64,slow-save')
      .mockResolvedValueOnce('data:image/webp;base64,latest');
    vi.spyOn(features, 'setGridBackgroundUrl').mockImplementationOnce(
      () => new Promise<void>((r) => { resolveSettle = r; }),
    );
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [new File(['3'], 'third.png', { type: 'image/png' })]);
    fileInput(wrapper).element.dispatchEvent(new Event('change'));
    await flushPromises();
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [new File(['4'], 'fourth.png', { type: 'image/png' })]);
    fileInput(wrapper).element.dispatchEvent(new Event('change'));
    await flushPromises();
    resolveSettle();
    await flushPromises();
    expect(features.gridBackgroundUrl).toBe('data:image/webp;base64,latest');

    // Overlapping upload that rejects late is also ignored
    let rejectSlow!: (err: Error) => void;
    vi.mocked(processGridBackgroundFile)
      .mockImplementationOnce(() => new Promise((_, rej) => { rejectSlow = rej; }))
      .mockResolvedValueOnce('data:image/webp;base64,fresh');
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [new File(['5'], 'fifth.png', { type: 'image/png' })]);
    fileInput(wrapper).element.dispatchEvent(new Event('change'));
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [new File(['6'], 'sixth.png', { type: 'image/png' })]);
    fileInput(wrapper).element.dispatchEvent(new Event('change'));
    await flushPromises();
    rejectSlow(new GridBackgroundError('Late error'));
    await flushPromises();
    expect(features.gridBackgroundUrl).toBe('data:image/webp;base64,fresh');

    vi.unstubAllGlobals();
    wrapper.unmount();
  });

  it('shows background errors and clears the wallpaper', async () => {
    vi.mocked(processGridBackgroundFile).mockRejectedValue(new GridBackgroundError('Too big'));
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const file = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [file]);
    await fileInput(wrapper).trigger('change');
    await flushPromises();
    expect(wrapper.find('.error').text()).toBe('Too big');

    vi.mocked(processGridBackgroundFile).mockResolvedValue('data:image/jpeg;base64,wall');
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [file]);
    await fileInput(wrapper).trigger('change');
    await flushPromises();
    await wrapper.find('.pill.subtle').trigger('click');
    expect(useSessionFeaturesStore().gridBackgroundUrl).toBe('');
    expect(cmdSpy).toHaveBeenCalledWith('room', JSON.stringify({ action: 'clear' }));
    wrapper.unmount();
  });

  it('handles generic background failures', async () => {
    vi.mocked(processGridBackgroundFile).mockRejectedValue(new Error('boom'));
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const file = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, [file]);
    await fileInput(wrapper).trigger('change');
    await flushPromises();
    expect(wrapper.find('.error').text()).toBe('Could not use that image.');
    wrapper.unmount();
  });

  it('ignores empty background file selection', async () => {
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    setInputFiles(fileInput(wrapper).element as HTMLInputElement, []);
    await fileInput(wrapper).trigger('change');
    await flushPromises();
    expect(processGridBackgroundFile).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('uploads a notes template and publishes when notes are empty', async () => {
    vi.mocked(processNotesTemplateFile).mockResolvedValue('# Agenda');
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const file = new File(['# Agenda'], 'notes.md', { type: 'text/markdown' });
    setInputFiles(fileInput(wrapper, 1).element as HTMLInputElement, [file]);
    await fileInput(wrapper, 1).trigger('change');
    await flushPromises();
    const features = useSessionFeaturesStore();
    expect(features.notesTemplate).toBe('# Agenda');
    expect(features.sharedNotes).toBe('# Agenda');
    expect(cmdSpy).toHaveBeenCalledWith('notes', expect.stringContaining('"action":"yjs_begin"'));
    expect(wrapper.find('.templateStatus').exists()).toBe(true);
    wrapper.unmount();
  });

  it('stores template without overwriting existing shared notes', async () => {
    const features = useSessionFeaturesStore();
    features.sharedNotes = 'existing';
    vi.mocked(processNotesTemplateFile).mockResolvedValue('# Template');
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const file = new File(['# Template'], 'notes.md', { type: 'text/markdown' });
    setInputFiles(fileInput(wrapper, 1).element as HTMLInputElement, [file]);
    await fileInput(wrapper, 1).trigger('change');
    await flushPromises();
    expect(features.notesTemplate).toBe('# Template');
    expect(features.sharedNotes).toBe('# Template');
    expect(cmdSpy).toHaveBeenCalledWith('notes', expect.stringContaining('"action":"yjs_begin"'));
    await wrapper.findAll('.pill.subtle')[0]!.trigger('click');
    expect(features.notesTemplate).toBe('');
    wrapper.unmount();
  });

  it('shows template errors and ignores empty selection', async () => {
    vi.mocked(processNotesTemplateFile).mockRejectedValue(new NotesTemplateError('Bad file'));
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const file = new File(['x'], 'notes.md', { type: 'text/markdown' });
    setInputFiles(fileInput(wrapper, 1).element as HTMLInputElement, [file]);
    await fileInput(wrapper, 1).trigger('change');
    await flushPromises();
    expect(wrapper.findAll('.error').at(-1)?.text()).toBe('Bad file');

    vi.mocked(processNotesTemplateFile).mockRejectedValue(new Error('boom'));
    setInputFiles(fileInput(wrapper, 1).element as HTMLInputElement, [file]);
    await fileInput(wrapper, 1).trigger('change');
    await flushPromises();
    expect(wrapper.findAll('.error').at(-1)?.text()).toBe('Could not read that template.');

    setInputFiles(fileInput(wrapper, 1).element as HTMLInputElement, []);
    await fileInput(wrapper, 1).trigger('change');
    await flushPromises();
    expect(processNotesTemplateFile).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('prompts to toggle room features with confirmation modal', async () => {
    const features = useSessionFeaturesStore();
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);

    // Initial state: chat is enabled
    const toggleBtns = wrapper.findAll('.featureToggleBtn');
    expect(toggleBtns.length).toBe(5);
    expect(toggleBtns[0].text()).toBe('Disable');

    // Click Disable for Public Chat
    await toggleBtns[0].trigger('click');
    expect(wrapper.find('.confirmModalOverlay').exists()).toBe(true);
    expect(wrapper.find('.confirmModalText').text()).toContain('disable Public Chat');

    // Click Cancel
    await wrapper.find('.cancelConfirmBtn').trigger('click');
    expect(wrapper.find('.confirmModalOverlay').exists()).toBe(false);
    expect(features.enabledFeatures.chat).not.toBe(false);

    // Click Disable again and Confirm
    await toggleBtns[0].trigger('click');
    await wrapper.find('.applyConfirmBtn').trigger('click');
    expect(features.enabledFeatures.chat).toBe(false);
    expect(cmdSpy).toHaveBeenCalledWith('config', expect.stringContaining('"chat":false'));
    expect(wrapper.find('.confirmModalOverlay').exists()).toBe(false);

    // Now button says Enable
    expect(wrapper.findAll('.featureToggleBtn')[0].text()).toBe('Enable');

    // Click Enable and Confirm
    await wrapper.findAll('.featureToggleBtn')[0].trigger('click');
    expect(wrapper.find('.confirmModalText').text()).toContain('enable Public Chat');
    await wrapper.find('.applyConfirmBtn').trigger('click');
    expect(features.enabledFeatures.chat).toBe(true);

    cmdSpy.mockRestore();
    wrapper.unmount();
  });

  it('shows background and notes template without room-wide switches', async () => {
    const { wrapper } = await mountWithApp(HostRoomSettingsSection, {
      props: { appearanceOnly: true },
    });
    expect(wrapper.text()).toContain('Room appearance');
    expect(wrapper.text()).toContain('Notes template');
    expect(wrapper.find('#lobbyFormSelect').exists()).toBe(false);
    expect(wrapper.find('.featureToggleBtn').exists()).toBe(false);
    wrapper.unmount();
  });

  it('sends the lobby form to people already in the room', async () => {
    const features = useSessionFeaturesStore();
    features.isVerifiedHost = true;
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        lobbyEnabled: true,
        lobbyForm: 'name',
        stagePromotionEnabled: true,
        allowParticipantRecording: false,
        notesTemplate: '',
      }),
    }));
    const { wrapper, router } = await mountWithApp(HostRoomSettingsSection);
    await wrapper.find('#lobbyFormSelect').setValue('details');
    expect(features.lobbyForm).toBe('details');
    await router.push('/session/room-1');
    await wrapper.find('#lobbyFormSelect').setValue('name');
    expect(features.lobbyForm).toBe('name');
    expect(cmdSpy).toHaveBeenCalledWith('config', expect.stringContaining('"lobbyForm":"name"'));
    await flushPromises();
    wrapper.unmount();
  });

  it('hides chat and poll toggles when eventyayMeet is true', async () => {
    const features = useSessionFeaturesStore();
    features.eventyayMeet = true;
    const { wrapper } = await mountWithApp(HostRoomSettingsSection);
    const toggleBtns = wrapper.findAll('.featureToggleBtn');
    expect(toggleBtns.length).toBe(3);
    const featureNames = wrapper.findAll('.featureName').map((el) => el.text());
    expect(featureNames).not.toContain('Public Chat');
    expect(featureNames).not.toContain('Polls');
    expect(featureNames).toContain('Shared Notes');
    expect(featureNames).toContain('Whiteboard');
    expect(featureNames).toContain('Stage Spotlight');
    wrapper.unmount();
  });
});
