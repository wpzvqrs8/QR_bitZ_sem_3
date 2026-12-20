import React, { useState, useEffect } from "react";

export function NotesPage() {
  const [notes, setNotes] = useState([]);
  const [body, setBody] = useState("");

  useEffect(() => {
    fetch("/api/notes")
      .then((res) => res.json())
      .then((data) => setNotes(data))
      .catch((err) => console.error(err));
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    const res = await fetch("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });
    const created = await res.json();
    setNotes((prev) => [...prev, created]);
    setBody("");
  }

  return (
    <div className="container">
      <h1>Notes</h1>
      <form onSubmit={handleSubmit}>
        <input value={body} onChange={(e) => setBody(e.target.value)} />
        <button type="submit">Save</button>
      </form>
      <ul>{notes.map((n) => <li key={n._id}>{n.body}</li>)}</ul>
    </div>
  );
}
export default NotesPage;
