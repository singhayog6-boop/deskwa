import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Search,
  Plus,
  Upload,
  Download,
  Trash2,
  Edit2,
  Ban,
  CheckCircle2,
  X,
} from 'lucide-react';
import type { ContactRow } from '../types';
import { apiFetch } from '../lib/api';
import { formatDateTime, formatPhone } from '../lib/format';

interface ContactsViewProps {
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
}

export function ContactsView({ notify }: ContactsViewProps) {
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [tagCounts, setTagCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedTag, setSelectedTag] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'blocked'>('all');

  // Add/Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ContactRow | null>(null);
  const [formPhone, setFormPhone] = useState('');
  const [formName, setFormName] = useState('');
  const [formTags, setFormTags] = useState('Customer');
  const [saving, setSaving] = useState(false);

  // CSV Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [defaultTag, setDefaultTag] = useState('Customer');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleExportCsv() {
    try {
      const res = await fetch('/api/contacts/export', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Could not export contacts.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'deskwa-contacts.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not export contacts.', 'error');
    }
  }

  const loadContacts = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (selectedTag !== 'all') qs.set('tag', selectedTag);
      if (statusFilter !== 'all') qs.set('filter', statusFilter);
      const res = await apiFetch<{ contacts: ContactRow[]; tagCounts: Record<string, number> }>(
        `/api/contacts?${qs.toString()}`
      );
      setContacts(res.contacts || []);
      setTagCounts(res.tagCounts || {});
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load contacts.', 'error');
    } finally {
      setLoading(false);
    }
  }, [search, selectedTag, statusFilter, notify]);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  function openAdd() {
    setEditing(null);
    setFormPhone('');
    setFormName('');
    setFormTags('Customer');
    setModalOpen(true);
  }

  function openEdit(c: ContactRow) {
    setEditing(c);
    setFormPhone(c.phone);
    setFormName(c.name);
    setFormTags(c.tags);
    setModalOpen(true);
  }

  async function handleSaveContact(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/api/contacts/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: formName, tags: formTags }),
        });
        notify('Contact updated.', 'success');
      } else {
        await apiFetch('/api/contacts', {
          method: 'POST',
          body: JSON.stringify({ phone: formPhone, name: formName, tags: formTags }),
        });
        notify('Contact added.', 'success');
      }
      setModalOpen(false);
      await loadContacts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save contact.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleBlock(c: ContactRow) {
    try {
      await apiFetch(`/api/contacts/${c.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isBlocked: c.is_blocked === 0 }),
      });
      notify(
        c.is_blocked === 0 ? `${c.name || formatPhone(c.phone)} marked as opted out.` : 'Contact reactivated.',
        'success'
      );
      await loadContacts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update status.', 'error');
    }
  }

  async function handleDelete(c: ContactRow) {
    try {
      await apiFetch(`/api/contacts/${c.id}`, { method: 'DELETE' });
      notify('Contact removed.', 'success');
      await loadContacts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete contact.', 'error');
    }
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsvText(String(reader.result || ''));
    reader.readAsText(file);
  }

  async function handleImportCsv(e: React.FormEvent) {
    e.preventDefault();
    if (!csvText.trim()) {
      notify('Upload a CSV file or paste CSV rows first.', 'error');
      return;
    }
    setImporting(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/contacts/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText, defaultTag }),
      });
      notify(res.message, 'success');
      setImportOpen(false);
      setCsvText('');
      await loadContacts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not import CSV.', 'error');
    } finally {
      setImporting(false);
    }
  }

  const tagList = Object.keys(tagCounts).sort();

  return (
    <div className="space-y-5 animate-panel">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-[#8696A0] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, tag..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#162228] border border-[#233138] focus:border-[#00A884] text-sm text-[#E9EDEF] placeholder-[#8696A0] focus:outline-none"
            />
          </div>

          <select
            value={selectedTag}
            onChange={(e) => setSelectedTag(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#162228] border border-[#233138] text-xs text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
          >
            <option value="all">All Tags</option>
            {tagList.map((t) => (
              <option key={t} value={t}>
                {t} ({tagCounts[t]})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 p-1 bg-[#111B21] border border-[#233138] rounded-lg">
            {(
              [
                ['all', 'All'],
                ['active', 'Active'],
                ['blocked', 'Opted Out'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setStatusFilter(k)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === k ? 'bg-[#202C33] text-[#E9EDEF]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 rounded-lg bg-[#162228] hover:bg-[#202C33] border border-[#233138] text-xs font-medium text-[#E9EDEF] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="px-3 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#00A884]" />
            <span>Import CSV</span>
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="px-3.5 py-2 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Contact</span>
          </button>
        </div>
      </div>

      {/* Contacts Table */}
      <div className="bg-[#162228] border border-[#233138] rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-xs text-[#8696A0]">Loading contacts...</div>
        ) : contacts.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <p className="text-sm text-[#E9EDEF] font-medium">No contacts found</p>
            <p className="text-xs text-[#8696A0]">
              Add a customer manually or import a CSV spreadsheet to automatically clean Indian phone numbers.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-[#8696A0] bg-[#111B21]/60 border-b border-[#233138]">
                  <th className="px-6 py-3">Name</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3">Tags</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Added</th>
                  <th className="px-6 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#233138]">
                {contacts.map((c) => (
                  <tr key={c.id} className="hover:bg-[#1B2A31]/50 transition-colors">
                    <td className="px-6 py-3 font-medium text-[#E9EDEF]">
                      {c.name || <span className="text-[#667781]">Unnamed</span>}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-xs text-[#E9EDEF]/90">
                      {formatPhone(c.phone)}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#8696A0]">
                      {c.tags ? c.tags.split(',').map((t) => t.trim()).join(' · ') : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {c.is_blocked ? (
                        <span className="text-[#E05252] font-medium">Opted out</span>
                      ) : (
                        <span className="text-[#00C49A] font-medium">Active</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#667781] tabular-nums">
                      {formatDateTime(c.created_at)}
                    </td>
                    <td className="px-6 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          title="Edit contact"
                          className="p-1.5 rounded-md text-[#8696A0] hover:text-[#E9EDEF] hover:bg-[#202C33] cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleBlock(c)}
                          title={c.is_blocked ? 'Reactivate contact' : 'Mark as opted out (STOP)'}
                          className="p-1.5 rounded-md text-[#8696A0] hover:text-[#D99B26] hover:bg-[#202C33] cursor-pointer"
                        >
                          {c.is_blocked ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#00A884]" />
                          ) : (
                            <Ban className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(c)}
                          title="Delete contact"
                          className="p-1.5 rounded-md text-[#8696A0] hover:text-[#E05252] hover:bg-[#202C33] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Contact Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveContact}
            className="w-full max-w-md bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-4 animate-panel"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#E9EDEF]">
                {editing ? 'Edit Contact' : 'Add New Contact'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-[#8696A0] hover:text-[#E9EDEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1">Phone Number</label>
              <input
                type="text"
                disabled={Boolean(editing)}
                value={formPhone}
                onChange={(e) => setFormPhone(e.target.value)}
                placeholder="e.g., 98XXXXXXXX (auto-adds +91)"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono text-[#E9EDEF] disabled:opacity-60 focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1">Customer Name</label>
              <input
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g., Customer Name"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1">Tags (comma-separated)</label>
              <input
                type="text"
                value={formTags}
                onChange={(e) => setFormTags(e.target.value)}
                placeholder="Customer, VIP, New Lead"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-[#202C33] text-xs font-medium text-[#E9EDEF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Contact'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Import CSV Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleImportCsv}
            className="w-full max-w-lg bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-4 animate-panel"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#E9EDEF]">Import Contacts from CSV</h3>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="text-[#8696A0] hover:text-[#E9EDEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#8696A0]">
              We automatically strip spaces/dashes, add 91 to 10-digit Indian numbers, and skip duplicates and invalid rows.
            </p>
            <div className="flex items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileSelect}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] cursor-pointer"
              >
                Choose CSV File
              </button>
              <span className="text-xs text-[#667781]">or paste rows below</span>
            </div>
            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={'Name,Phone,Tags\nCustomer Name,98XXXXXXXX,Customer'}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs font-mono text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
            />
            <div>
              <label className="block text-xs text-[#8696A0] mb-1">Default Tag (if no Tags column)</label>
              <input
                type="text"
                value={defaultTag}
                onChange={(e) => setDefaultTag(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-4 py-2 rounded-lg bg-[#202C33] text-xs font-medium text-[#E9EDEF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={importing}
                className="px-4 py-2 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] cursor-pointer disabled:opacity-50"
              >
                {importing ? 'Importing...' : 'Clean & Import'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
