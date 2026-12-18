// The desktop window navigates to the daemon once it is ready.
// Keep the status text stable for screen readers while the CSS indicator runs.
document.getElementById("loading")?.setAttribute("role", "status");
