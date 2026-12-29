document.addEventListener("DOMContentLoaded", () => {
  const openBtn = document.getElementById("open-receiver-modal");
  const closeBtn = document.getElementById("close-receiver-modal");
  const dialog = document.getElementById("receiver-dialog");
  const copyBtn = document.getElementById("btn-copy-rec-url");
  const urlInput = document.getElementById("receiver-url-input");
  const copyStatus = document.getElementById("copy-status");

  if (openBtn && dialog) {
    openBtn.addEventListener("click", () => {
      dialog.showModal();
    });
  }

  if (closeBtn && dialog) {
    closeBtn.addEventListener("click", () => dialog.close());
  }

  // Close when clicking outside the modal sheet
  if (dialog) {
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
  }

  // One-click copy receiver URL
  if (copyBtn && urlInput) {
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(urlInput.value);
        copyStatus.textContent = "Copied!";
        copyBtn.textContent = "Copied";
        setTimeout(() => {
          copyStatus.textContent = "Ready";
          copyBtn.textContent = "Copy";
        }, 2000);
      } catch {
        urlInput.select();
        document.execCommand("copy");
      }
    });
  }
});
