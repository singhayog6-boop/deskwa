export function formatCurrency(amount: number, symbol = '₹', decimals = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${symbol}${safe.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatPhone(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return digits ? `+${digits}` : '';
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) {
    return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  }
  if (diffSec < 86400 * 7) {
    return date.toLocaleDateString('en-IN', { weekday: 'short' });
  }
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function formatShortTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function categoryLabel(category: string): string {
  switch ((category || '').toLowerCase()) {
    case 'marketing':
      return 'Marketing';
    case 'utility':
      return 'Utility';
    case 'authentication':
      return 'Authentication';
    case 'service':
      return 'Service';
    default:
      return category;
  }
}

export function statusColorClass(status: string): string {
  switch ((status || '').toUpperCase()) {
    case 'APPROVED':
    case 'COMPLETED':
    case 'CONNECTED':
      return 'text-[#00C49A]';
    case 'PENDING':
    case 'RUNNING':
    case 'PAUSED':
      return 'text-[#D99B26]';
    case 'REJECTED':
    case 'FAILED':
    case 'CANCELLED':
      return 'text-[#E05252]';
    default:
      return 'text-[#8696A0]';
  }
}
