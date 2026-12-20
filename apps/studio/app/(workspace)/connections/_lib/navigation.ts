/** Sends the browser to the provider's exact authorization URL returned by the OAuth start route. */
export function navigateToAuthorization(url: string) {
  window.location.assign(url);
}
