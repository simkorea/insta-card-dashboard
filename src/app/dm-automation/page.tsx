'use client';
import { useState, useEffect } from 'react';
import {
  Zap,
  Plus,
  Loader2,
  Trash2,
  AlertTriangle,
  X,
  LayoutTemplate,
  ChevronDown,
  ChevronUp,
  Pencil,
  UserCheck,
  Info,
} from 'lucide-react';

interface Rule {
  id: string;
  keyword: string;
  dm_message: string;
  comment_reply: string | null;
  is_active: boolean;
  match_count: number;
  created_at: string;
  require_follow?: boolean | null;
  follow_prompt_message?: string | null;
  follow_retry_message?: string | null;
}

interface Template {
  id: string;
  category: string;
  title: string;
  content: string;
}

const DEFAULT_FOLLOW_PROMPT =
  '자료를 받으시려면 먼저 계정을 팔로우해 주세요 🙏\n팔로우 후 아래 버튼을 누르면 바로 보내드릴게요.';
const DEFAULT_FOLLOW_RETRY =
  '아직 팔로우가 확인되지 않았어요 🥲\n계정을 팔로우하신 뒤 아래 버튼을 다시 눌러주세요. 바로 보내드릴게요!';
const DEFAULT_COMMENT_REPLY = 'DM 보내드렸어요! 확인해주세요 😊';

function byteLength(text: string) {
  return new TextEncoder().encode(text).length;
}

export default function DmAutomationPage() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [followColumns, setFollowColumns] = useState<boolean>(true);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [dmMessage, setDmMessage] = useState('');
  const [commentReply, setCommentReply] = useState(DEFAULT_COMMENT_REPLY);
  const [requireFollow, setRequireFollow] = useState(false);
  const [followPromptMessage, setFollowPromptMessage] = useState('');
  const [followRetryMessage, setFollowRetryMessage] = useState('');
  const [showTemplates, setShowTemplates] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [formWarning, setFormWarning] = useState('');

  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmActivateId, setConfirmActivateId] = useState<string | null>(null);

  const [webhook, setWebhook] = useState<{
    state: 'idle' | 'loading' | 'done' | 'error';
    fields?: string[];
    message?: string;
  }>({ state: 'idle' });

  const readWebhookFields = async () => {
    setWebhook({ state: 'loading' });
    try {
      const res = await fetch('/api/instagram/settings/webhook-subscribe');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');
      const first = data.data?.[0] ?? {};
      const raw = first.subscribed_fields ?? data.subscribed_fields ?? [];
      const fields = (Array.isArray(raw) ? raw : []).map((f: unknown) =>
        String(typeof f === 'string' ? f : (f as { name?: string })?.name ?? '')
      );
      setWebhook({ state: 'done', fields });
    } catch (e) {
      setWebhook({ state: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const updateWebhook = async () => {
    setWebhook({ state: 'loading' });
    try {
      const res = await fetch('/api/instagram/settings/webhook-subscribe', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '구독 갱신 실패');
      await readWebhookFields();
    } catch (e) {
      setWebhook({ state: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const load = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/dm-automation-rules');
      const data = await res.json();
      setRules(data.items || []);
      if (typeof data.followColumns === 'boolean') setFollowColumns(data.followColumns);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    load();
    fetch('/api/comment-templates')
      .then(res => res.json())
      .then(data => setTemplates(data.templates || []))
      .catch(() => {});
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setKeyword('');
    setDmMessage('');
    setCommentReply(DEFAULT_COMMENT_REPLY);
    setRequireFollow(false);
    setFollowPromptMessage('');
    setFollowRetryMessage('');
    setShowTemplates(false);
    setFormError('');
    setFormWarning('');
  };

  const startEdit = (rule: Rule) => {
    setEditingId(rule.id);
    setKeyword(rule.keyword);
    setDmMessage(rule.dm_message);
    setCommentReply(rule.comment_reply ?? '');
    setRequireFollow(rule.require_follow === true);
    setFollowPromptMessage(rule.follow_prompt_message ?? '');
    setFollowRetryMessage(rule.follow_retry_message ?? '');
    setShowForm(true);
    setFormError('');
    setFormWarning('');
  };

  const handleSubmit = async () => {
    if (!keyword.trim() || !dmMessage.trim()) {
      setFormError('키워드와 DM 메시지는 필수예요');
      return;
    }
    setIsSaving(true);
    setFormError('');
    setFormWarning('');
    try {
      const payload = {
        keyword,
        dmMessage,
        commentReply,
        requireFollow: followColumns ? requireFollow : false,
        followPromptMessage,
        followRetryMessage,
      };
      const res = await fetch(
        editingId ? `/api/dm-automation-rules/${editingId}` : '/api/dm-automation-rules',
        {
          method: editingId ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '저장 실패');
      resetForm();
      setShowForm(false);
      if (data.warning) setFormWarning(data.warning);
      await load();
    } catch (e: any) {
      setFormError(e.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggle = async (rule: Rule) => {
    // 켜는 경우(비활성 → 활성)에만 한 번 더 확인 — 이 순간부터 사람 검수 없이 바로 발송되기 때문
    if (!rule.is_active && confirmActivateId !== rule.id) {
      setConfirmActivateId(rule.id);
      return;
    }
    setConfirmActivateId(null);
    setTogglingId(rule.id);
    try {
      const res = await fetch(`/api/dm-automation-rules/${rule.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !rule.is_active }),
      });
      const data = await res.json();
      if (res.ok) setRules(prev => prev.map(r => (r.id === rule.id ? data.item : r)));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/dm-automation-rules/${id}`, { method: 'DELETE' });
    setRules(prev => prev.filter(r => r.id !== id));
  };

  const dmBytes = byteLength(dmMessage);

  return (
    <div className="max-w-3xl mx-auto px-4 md:px-6 py-6 md:py-8">
      <div className="mb-6 md:mb-8 pl-10 md:pl-0">
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><Zap size={20} className="text-amber-500" /> 키워드 자동 DM</h1>
        <p className="text-xs md:text-sm text-gray-500 mt-1">댓글에 특정 키워드가 포함되면 사람 검수 없이 즉시 DM을 자동 발송합니다</p>
      </div>

      <div className="flex items-start gap-2.5 p-4 bg-amber-50 border border-amber-200 rounded-2xl mb-6">
        <AlertTriangle size={16} className="text-amber-500 shrink-0 mt-0.5" />
        <p className="text-xs text-amber-800 leading-relaxed">
          다른 받은함(댓글/DM) 기능과 달리 이 규칙은 <b>켜두면 사람 확인 없이 즉시 전송</b>됩니다.
          문구는 미리 정한 템플릿이라 안전하지만, 켜기 전에 내용을 꼭 다시 확인해주세요.
          새로 만든 규칙은 항상 꺼진 상태로 시작합니다.
        </p>
      </div>

      {!followColumns && (
        <div className="flex items-start gap-2.5 p-4 bg-red-50 border border-red-200 rounded-2xl mb-6">
          <Info size={16} className="text-red-500 shrink-0 mt-0.5" />
          <p className="text-xs text-red-800 leading-relaxed">
            DB에 <b>팔로우 확인 컬럼이 아직 없습니다.</b> Supabase SQL Editor에서
            <code className="mx-1 px-1 py-0.5 bg-white rounded border border-red-200">dm_automation_follow_check.sql</code>
            을 실행하기 전까지는 2단계(팔로우 체크)를 저장할 수 없고, 1단계 즉시 발송으로만 동작합니다.
          </p>
        </div>
      )}

      {formWarning && (
        <div className="flex items-start gap-2.5 p-3.5 bg-amber-50 border border-amber-200 rounded-2xl mb-4">
          <AlertTriangle size={15} className="text-amber-500 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-800 leading-relaxed whitespace-pre-wrap">{formWarning}</p>
        </div>
      )}

      <button
        onClick={() => {
          if (showForm) {
            resetForm();
            setShowForm(false);
          } else {
            resetForm();
            setShowForm(true);
          }
        }}
        className="flex items-center gap-2 px-4 py-2.5 bg-primary-600 hover:bg-primary-700 text-white rounded-xl text-sm font-bold mb-4"
      >
        {showForm ? <X size={14} /> : <Plus size={14} />}
        {showForm ? '취소' : '규칙 추가'}
      </button>

      {showForm && (
        <div className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm mb-6 space-y-3">
          {editingId && (
            <p className="text-[11px] font-bold text-primary-700 bg-primary-50 rounded-lg px-2.5 py-1.5">
              규칙 수정 중 — 저장해도 켜짐/꺼짐 상태는 그대로 유지됩니다
            </p>
          )}

          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1.5">트리거 키워드</label>
            <input
              type="text"
              value={keyword}
              onChange={e => setKeyword(e.target.value)}
              placeholder="예: 가격, 정보, DM"
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-primary-400 focus:ring-1 focus:ring-primary-100"
            />
            <p className="text-[11px] text-gray-400 mt-1">댓글 내용에 이 단어가 포함되면(부분일치) 매칭돼요</p>
          </div>

          <div className={`rounded-xl border p-3 ${requireFollow ? 'border-primary-200 bg-primary-50/60' : 'border-gray-200 bg-gray-50'}`}>
            <button
              type="button"
              onClick={() => setRequireFollow(v => !v)}
              disabled={!followColumns}
              className="flex items-center justify-between w-full text-left disabled:opacity-50"
            >
              <span className="flex items-center gap-2">
                <UserCheck size={14} className={requireFollow ? 'text-primary-600' : 'text-gray-400'} />
                <span className="text-xs font-bold text-gray-800">팔로우 확인 후 발송 (2단계)</span>
              </span>
              <span
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${requireFollow ? 'bg-primary-600' : 'bg-gray-300'}`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${requireFollow ? 'translate-x-4' : 'translate-x-0.5'}`}
                />
              </span>
            </button>
            <p className="text-[11px] text-gray-500 mt-1.5 leading-relaxed">
              켜면 댓글에 자료를 바로 보내지 않고, <b>“팔로우 확인 &amp; 자료 받기” 버튼</b>이 달린 1차 안내만 보냅니다.
              상대가 버튼을 누르면 팔로우 여부를 확인해, 팔로우했으면 아래 최종 메시지(자료 링크)를 보냅니다.
            </p>
          </div>

          {requireFollow && (
            <>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">1차 안내 문구 <span className="text-gray-400 font-normal">(비워두면 기본 문구)</span></label>
                <textarea
                  value={followPromptMessage}
                  onChange={e => setFollowPromptMessage(e.target.value)}
                  placeholder={DEFAULT_FOLLOW_PROMPT}
                  rows={3}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none resize-none focus:border-primary-400 focus:ring-1 focus:ring-primary-100"
                />
                <p className="text-[11px] text-gray-400 mt-1">버튼 본문 한도 640자 · 버튼 이름은 “팔로우 확인 &amp; 자료 받기”로 고정</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">미팔로우 시 재안내 문구 <span className="text-gray-400 font-normal">(비워두면 기본 문구)</span></label>
                <textarea
                  value={followRetryMessage}
                  onChange={e => setFollowRetryMessage(e.target.value)}
                  placeholder={DEFAULT_FOLLOW_RETRY}
                  rows={3}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none resize-none focus:border-primary-400 focus:ring-1 focus:ring-primary-100"
                />
                <p className="text-[11px] text-gray-400 mt-1">팔로우가 확인되지 않을 때 “팔로우 완료! 마저 확인” 버튼과 함께 다시 보냅니다</p>
              </div>
            </>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-gray-700">
                {requireFollow ? '팔로우 확인 후 보낼 최종 메시지 (자료·노션·PDF 링크)' : '자동 발송할 DM 메시지'}
              </label>
              <button
                type="button"
                onClick={() => setShowTemplates(v => !v)}
                className="flex items-center gap-1 text-[11px] font-bold text-gray-500 hover:text-primary-700"
              >
                <LayoutTemplate size={11} /> 템플릿에서 가져오기
                {showTemplates ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              </button>
            </div>
            {showTemplates && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mb-2 max-h-40 overflow-y-auto bg-gray-50 rounded-xl p-2">
                {templates.map(t => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => { setDmMessage(t.content); setShowTemplates(false); }}
                    className="text-left p-2 rounded-lg bg-white border border-gray-200 text-[11px] hover:bg-primary-50 line-clamp-2"
                  >
                    {t.content}
                  </button>
                ))}
              </div>
            )}
            <textarea
              value={dmMessage}
              onChange={e => setDmMessage(e.target.value)}
              placeholder="DM으로 자동 발송될 내용을 입력하세요"
              rows={3}
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none resize-none focus:border-primary-400 focus:ring-1 focus:ring-primary-100"
            />
            {dmBytes > 1000 && (
              <p className="text-[11px] text-red-500 mt-1">
                {dmBytes.toLocaleString()}바이트 — 인스타 메시지는 1,000바이트(한글 약 330자)까지만 보낼 수 있어 뒤가 잘립니다
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1.5">댓글에 남길 공개 답글 <span className="text-gray-400 font-normal">(선택)</span></label>
            <input
              type="text"
              value={commentReply}
              onChange={e => setCommentReply(e.target.value)}
              placeholder="예: DM 보내드렸어요! 확인해주세요 😊"
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-primary-400 focus:ring-1 focus:ring-primary-100"
            />
          </div>

          {formError && <p className="text-red-500 text-xs whitespace-pre-wrap">{formError}</p>}

          <button
            onClick={handleSubmit}
            disabled={isSaving}
            className="flex items-center gap-2 px-5 py-2.5 bg-gray-900 hover:bg-black disabled:bg-gray-200 text-white rounded-xl text-sm font-bold"
          >
            {isSaving ? <Loader2 size={14} className="animate-spin" /> : editingId ? <Pencil size={14} /> : <Plus size={14} />}
            {isSaving ? '저장 중...' : editingId ? '수정 저장' : '규칙 저장 (꺼진 상태로 생성됨)'}
          </button>
        </div>
      )}

      {isLoading && (
        <div className="flex items-center justify-center py-12">
          <Loader2 size={24} className="animate-spin text-primary-400" />
        </div>
      )}
      {!isLoading && rules.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-gray-400">
          <Zap size={36} className="text-gray-200 mb-3" />
          <p className="font-bold text-gray-500">등록된 규칙이 없습니다</p>
        </div>
      )}

      <div className="space-y-3">
        {rules.map(rule => (
          <div key={rule.id} className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                  <span className="text-xs font-bold bg-primary-50 text-primary-700 px-2 py-1 rounded-full">"{rule.keyword}"</span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${rule.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                    {rule.is_active ? '켜짐 · 자동 발송 중' : '꺼짐'}
                  </span>
                  {rule.require_follow === true && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 flex items-center gap-1">
                      <UserCheck size={10} /> 팔로우 체크 ON
                    </span>
                  )}
                  <span className="text-[10px] text-gray-400">{rule.match_count}회 발송됨</span>
                </div>
                {rule.require_follow === true && (
                  <p className="text-[11px] text-indigo-700 bg-indigo-50/70 rounded-lg px-2 py-1.5 mb-1 whitespace-pre-wrap">
                    1차 안내: {rule.follow_prompt_message?.trim() || DEFAULT_FOLLOW_PROMPT}
                  </p>
                )}
                <p className="text-sm text-gray-700 whitespace-pre-wrap">
                  {rule.require_follow === true && <span className="text-[11px] font-bold text-gray-500 mr-1">최종:</span>}
                  {rule.dm_message}
                </p>
                {rule.comment_reply && (
                  <p className="text-xs text-gray-400 mt-1">💬 공개 답글: {rule.comment_reply}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => startEdit(rule)}
                  className="p-1.5 text-gray-300 hover:text-primary-600 rounded-lg hover:bg-primary-50"
                >
                  <Pencil size={14} />
                </button>
                <button
                  onClick={() => handleDelete(rule.id)}
                  className="p-1.5 text-gray-300 hover:text-red-500 rounded-lg hover:bg-red-50"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>

            {confirmActivateId === rule.id ? (
              <div className="mt-3 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                <span className="text-[11px] text-amber-800 flex-1">정말 켤까요? 이제부터 확인 없이 자동으로 DM이 나갑니다.</span>
                <button onClick={() => handleToggle(rule)} className="text-xs font-bold bg-amber-500 text-white px-3 py-1.5 rounded-lg">켜기</button>
                <button onClick={() => setConfirmActivateId(null)} className="text-xs font-bold text-gray-500 px-2">취소</button>
              </div>
            ) : (
              <button
                onClick={() => handleToggle(rule)}
                disabled={togglingId === rule.id}
                className={`mt-3 flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold ${rule.is_active ? 'bg-gray-100 text-gray-600 hover:bg-gray-200' : 'bg-green-600 text-white hover:bg-green-700'}`}
              >
                {togglingId === rule.id ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                {rule.is_active ? '끄기' : '켜기'}
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="mt-8 bg-gray-50 border border-gray-200 rounded-2xl p-4">
        <p className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
          <Info size={13} /> 2단계 준비: 인스타 웹훅 구독
        </p>
        <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
          팔로우 확인 버튼 탭은 <b>messaging_postbacks</b> 웹훅으로만 들어옵니다. 이 계정이 그 필드까지
          구독되어 있는지 한 번 확인해 두면, 버튼을 눌러도 아무 일이 없는 경우를 막을 수 있어요.
        </p>
        <div className="flex items-center gap-2 mt-2.5">
          <button
            onClick={readWebhookFields}
            disabled={webhook.state === 'loading'}
            className="px-3 py-1.5 text-[11px] font-bold bg-white border border-gray-200 rounded-lg hover:bg-gray-100 disabled:opacity-50"
          >
            {webhook.state === 'loading' ? '확인 중...' : '구독 상태 확인'}
          </button>
          <button
            onClick={updateWebhook}
            disabled={webhook.state === 'loading'}
            className="px-3 py-1.5 text-[11px] font-bold bg-gray-900 text-white rounded-lg hover:bg-black disabled:opacity-50"
          >
            구독 갱신
          </button>
        </div>
        {webhook.state === 'done' && (
          <p className="text-[11px] mt-2 text-gray-600">
            구독 중: {webhook.fields?.length ? webhook.fields.join(', ') : '없음'}
            {webhook.fields?.includes('messaging_postbacks') ? (
              <span className="text-green-600 font-bold"> · messaging_postbacks OK</span>
            ) : (
              <span className="text-red-500 font-bold"> · messaging_postbacks 없음 → 구독 갱신 필요</span>
            )}
          </p>
        )}
        {webhook.state === 'error' && (
          <p className="text-[11px] mt-2 text-red-500 whitespace-pre-wrap">{webhook.message}</p>
        )}
      </div>
    </div>
  );
}
