import React, { useState } from 'react';
import { saveSettings } from '../api.js';

export default function SettingsPanel({ settings, firstTime, onSaved }) {
  const [spaceKey, setSpaceKey] = useState(settings?.spaceKey || '');
  const [windowDays, setWindowDays] = useState(settings?.windowDays || 180);
  const [areaTypes, setAreaTypes] = useState(settings?.areaTypes || { epics: true, components: true, labels: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const toggle = (key) => setAreaTypes((current) => ({ ...current, [key]: !current[key] }));

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await saveSettings({ spaceKey: spaceKey.trim(), windowDays: Number(windowDays), areaTypes });
      await onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="kh-card">
      <h2>{firstTime ? 'Set up Keyholder for this project' : 'Settings'}</h2>
      <form onSubmit={submit} className="kh-form">
        <label>
          Confluence space key for handover guides
          <input value={spaceKey} onChange={(e) => setSpaceKey(e.target.value)} placeholder="For example SUP" required maxLength={255} />
        </label>
        <label>
          Look back this many days
          <input type="number" min={30} max={365} value={windowDays} onChange={(e) => setWindowDays(e.target.value)} required />
        </label>
        <fieldset>
          <legend>Treat these as areas</legend>
          <label className="kh-check">
            <input type="checkbox" checked={areaTypes.epics} onChange={() => toggle('epics')} /> Epics
          </label>
          <label className="kh-check">
            <input type="checkbox" checked={areaTypes.components} onChange={() => toggle('components')} /> Components
          </label>
          <label className="kh-check">
            <input type="checkbox" checked={areaTypes.labels} onChange={() => toggle('labels')} /> Labels
          </label>
        </fieldset>
        {error && <p className="kh-error-text">{error}</p>}
        <button className="kh-button kh-primary" type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save settings'}
        </button>
      </form>
    </section>
  );
}
