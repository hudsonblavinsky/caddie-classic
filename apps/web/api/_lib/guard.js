// Shared request guards for API routes.
export function checkPasscode(req, res) {
  const passcode = process.env.LAB_PASSCODE;
  if (passcode && req.headers["x-lab-passcode"] !== passcode) {
    res.status(401).json({ error: "Wrong or missing passcode" });
    return false;
  }
  return true;
}

export function sendError(res, err) {
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 502;
  res.status(status).json({ error: err.message });
}
