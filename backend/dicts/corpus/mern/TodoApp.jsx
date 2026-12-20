import React, { useState, useEffect } from "react";

export function TodoApp() {
  const [items, setItems] = useState([]);
  const [text, setText] = useState("");

  useEffect(() => {
    fetch("/api/todos")
      .then((res) => res.json())
      .then((data) => setItems(data))
      .catch((err) => console.error(err));
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!text.trim()) return;
    const res = await fetch("/api/todos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: text }),
    });
    const created = await res.json();
    setItems((prev) => [...prev, created]);
    setText("");
  }

  return (
    <div className="container">
      <h1>Todos</h1>
      <form onSubmit={handleSubmit}>
        <input value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit">Add</button>
      </form>
      <ul>{items.map((item) => <li key={item._id}>{item.title}</li>)}</ul>
    </div>
  );
}
export default TodoApp;
