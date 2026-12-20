document.addEventListener("DOMContentLoaded", () => {
  const form = document.querySelector("#item-form");
  const list = document.querySelector("#item-list");
  async function loadItems() {
    const res = await fetch("/api/items");
    const items = await res.json();
    list.innerHTML = "";
    items.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item.title;
      list.appendChild(li);
    });
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = document.querySelector("#title").value.trim();
    if (!title) return;
    await fetch("/api/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    form.reset();
    loadItems();
  });
  loadItems();
});
