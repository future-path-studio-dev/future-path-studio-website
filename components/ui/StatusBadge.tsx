const styles = {
  pending: "bg-amber-100 text-amber-900",
  approved: "bg-green-100 text-green-900",
  rejected: "bg-red-100 text-red-900",
  completed: "bg-blue-100 text-blue-900",
};

export default function StatusBadge({ status }: { status: keyof typeof styles }) {
  return <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold capitalize ${styles[status]}`}>{status}</span>;
}
