import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import AuthPrompt from './AuthPrompt.vue';

describe('AuthPrompt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
  });

  it('renders sign in form by default', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    expect(wrapper.text()).toContain('Sign In');
    expect(wrapper.text()).toContain('Create Account');
    wrapper.unmount();
  });

  it('switches to sign up form when Create Account tab is clicked', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const signUpTab = wrapper.findAll('.tab')[1];
    await signUpTab.trigger('click');
    expect(wrapper.text()).toContain('Display Name');
    expect(wrapper.text()).toContain('Confirm Password');
    wrapper.unmount();
  });

  it('shows email error when email is empty on submit', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const form = wrapper.find('form');
    await form.trigger('submit');
    expect(wrapper.find('#email').classes()).toContain('input-error');
    expect(wrapper.text()).toContain('Please fill out all fields.');
    wrapper.unmount();
  });

  it('shows password error when password is empty on submit', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const form = wrapper.find('form');
    await form.trigger('submit');
    expect(wrapper.find('#password').classes()).toContain('input-error');
    wrapper.unmount();
  });

  it('shows confirm password error when empty on sign up', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const signUpTab = wrapper.findAll('.tab')[1];
    await signUpTab.trigger('click');
    const form = wrapper.find('form');
    await form.trigger('submit');
    expect(wrapper.find('#confirmPassword').classes()).toContain('input-error');
    wrapper.unmount();
  });

  it('shows password mismatch error when passwords do not match', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const signUpTab = wrapper.findAll('.tab')[1];
    await signUpTab.trigger('click');
    
    const displayNameInput = wrapper.find('#displayName');
    const emailInput = wrapper.find('#email');
    const passwordInput = wrapper.find('#password');
    const confirmPasswordInput = wrapper.find('#confirmPassword');
    
    await displayNameInput.setValue('Test User');
    await emailInput.setValue('test@example.com');
    await passwordInput.setValue('password123');
    await confirmPasswordInput.setValue('different456');
    
    const form = wrapper.find('form');
    await form.trigger('submit');
    
    expect(wrapper.find('#confirmPassword').classes()).toContain('input-error');
    expect(wrapper.text()).toContain('Passwords do not match.');
    wrapper.unmount();
  });

  it('clears errors when switching tabs', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const form = wrapper.find('form');
    await form.trigger('submit');
    expect(wrapper.find('#email').classes()).toContain('input-error');
    
    const signInTab = wrapper.findAll('.tab')[0];
    await signInTab.trigger('click');
    expect(wrapper.find('#email').classes()).not.toContain('input-error');
    wrapper.unmount();
  });

  it('clears error when typing in input', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const form = wrapper.find('form');
    await form.trigger('submit');
    expect(wrapper.find('#email').classes()).toContain('input-error');
    
    const emailInput = wrapper.find('#email');
    await emailInput.setValue('test@example.com');
    expect(wrapper.find('#email').classes()).not.toContain('input-error');
    wrapper.unmount();
  });

  it('emits close event when close button is clicked', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const closeBtn = wrapper.find('.closeBtn');
    await closeBtn.trigger('click');
    expect(wrapper.emitted('close')).toBeTruthy();
    wrapper.unmount();
  });

  it('emits close event when backdrop is clicked', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const backdrop = wrapper.find('.dropdownBackdrop');
    await backdrop.trigger('click');
    expect(wrapper.emitted('close')).toBeTruthy();
    wrapper.unmount();
  });
});
