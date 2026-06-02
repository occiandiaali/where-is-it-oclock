// public/js/main.js

document.addEventListener("DOMContentLoaded", () => {
  // Example: show a global loading spinner when HTMX requests are active
  document.body.addEventListener("htmx:configRequest", () => {
    const loader = document.querySelector(".loading");
    if (loader) loader.style.display = "block";
  });

  document.body.addEventListener("htmx:afterRequest", () => {
    const loader = document.querySelector(".loading");
    if (loader) loader.style.display = "none";
  });

  // Example: animate city cards when they appear
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (node.classList && node.classList.contains("city-card")) {
          node.style.opacity = 0;
          setTimeout(() => {
            node.style.transition = "opacity 0.5s ease-in";
            node.style.opacity = 1;
          }, 50);
        }
      });
    });
  });

  observer.observe(document.querySelector(".cities"), { childList: true });

  // Example: show provider summary counts
  const providerCounts = { GeoNames: 0, Nominatim: 0 };
  document.querySelectorAll(".provider").forEach((el) => {
    const text = el.textContent;
    if (text.includes("GeoNames")) providerCounts.GeoNames++;
    if (text.includes("Nominatim")) providerCounts.Nominatim++;
  });

  const summary = document.createElement("div");
  summary.className = "provider-summary";
  summary.textContent = `Summary: ${providerCounts.GeoNames} from GeoNames, ${providerCounts.Nominatim} from Nominatim`;
  document.querySelector("main").prepend(summary);
});
