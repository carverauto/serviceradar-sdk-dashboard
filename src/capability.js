// The manifest check. A host without `capabilityAllowed` is trusted to gate the
// API itself (older hosts); a host that has it and says no is final.
export function capabilityDeclared(api, capability) {
  return typeof api?.capabilityAllowed !== "function" || api.capabilityAllowed(capability) === true
}
