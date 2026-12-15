import React, { useState } from 'react';
import { askGuides } from '../api.js';
import { cleanQuestion } from '../notice.js';

/** "Ask the handover guides": opens Rovo chat with the question, and the agent answers from the guides with links. */
export default function AskGuides({ projectKey, agent }) {
  const [question, setQuestion] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    if (!cleanQuestion(question)) return;
    setWorking(true);
    setError(null);
    try {
      await askGuides(question, projectKey, agent);
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <section className="kh-card">
      <h2>Ask the handover guides</h2>
      <p className="kh-muted">Ask how something is done. Keyholder answers from the guides your keyholders approved, with links, and says when no guide covers it.</p>
      <form className="kh-ask" onSubmit={submit}>
        <label className="kh-visually-hidden" htmlFor="kh-question">Your question</label>
        <input
          id="kh-question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="For example: how do we refund a customer whose card has expired?"
          maxLength={300}
        />
        <button className="kh-button kh-primary" type="submit" disabled={working || !cleanQuestion(question)}>
          {working ? 'Opening…' : 'Ask'}
        </button>
      </form>
      {error && <p className="kh-error-text">{error}</p>}
    </section>
  );
}
