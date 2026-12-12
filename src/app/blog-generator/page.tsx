'use client';
import { loadFullDesign } from '@/lib/cardnews/loadDesign';
import { useState, KeyboardEvent, useEffect, useRef } from 'react';
import JSZip from 'jszip';
import {
  FileText, Sparkles, Copy, CheckCheck, Loader2, ChevronDown,
  ChevronUp, Plus, X, Link2, Target, AlignLeft, Hash,
  MessageSquare, Wand2, Image as ImageIcon, Trash2, RefreshCw, Upload, Search, Crop, Download,
  LayoutGrid,
} from 'lucide-react';
import type { SlideBlock } from '@/lib/cardnews/blocks';
import { pagesToBlogSource } from '@/lib/cardnews/pagesToBlogSource';
import { withTagLine } from '@/lib/blog/tagLine';
import { buildZipBaseName, buildManuscriptText, buildImageFileName } from '@/lib/blog/zipManifest';
import QualityPanel from '@/components/blog/QualityPanel';
import ManuscriptMetrics from '@/components/blog/ManuscriptMetrics';
import { HybridRenderer } from '@/components/cardnews/HybridRenderer';
import { NewspaperRenderer } from '@/components/cardnews/NewspaperRenderer';

// 이미지 한 장을 저장소에 올리고 공개 주소를 돌려준다.
//
// 예전에는 'image' 라는 이름으로 보냈는데 /api/upload-image 는 'file' 만 받는다.
// 그래서 업로드가 매번 400 으로 실패하고, 조용히 base64(data:) 로 대신 들어가
// 글 저장 때 수 MB 짜리 문자열이 DB 에 쌓였다. 실패하면 그때만 base64 로 둔다.
async function uploadImageFile(file: File): Promise<string> {
  try {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/upload-image', { method: 'POST', body: form });
    const data = await res.json();
    if (data.url) return data.url as string;
    throw new Error(data.error || '업로드 주소를 받지 못했습니다');
  } catch (e) {
    console.error('이미지 업로드 실패, 브라우저 안에 임시로 둡니다:', e);
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
}

// 끌어다 놓은 것에서 파일을 꺼낸다. 폴더를 놓으면 안쪽까지 들어가 모두 모은다.
// dataTransfer.items 는 이벤트가 끝나면 비므로, 첫 await 전에 항목부터 잡아 둔다.
async function filesFromDrop(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items]
    .map(it => it.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e);
  if (entries.length === 0) return [...dt.files];

  const out: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      out.push(await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej)));
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // readEntries 는 한 번에 일부만 준다 — 빈 배열이 올 때까지 읽는다
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (batch.length === 0) break;
        for (const child of batch) await walk(child);
      }
    }
  };
  for (const entry of entries) await walk(entry);
  return out;
}

const FORMATS = [
  { id: 'naver', label: '네이버 블로그', icon: '🟢', desc: '이모지+가독성 중심, 해시태그' },
  { id: 'tistory', label: '티스토리 / 워드프레스', icon: '🔵', desc: 'SEO 최적화, 전문적' },
  { id: 'instagram', label: '인스타 캡처용', icon: '🟣', desc: '짧고 임팩트, 이모지' },
];

const TONE_OPTIONS = [
  { value: 'professional', label: '전문적' },
  { value: 'friendly', label: '친근한' },
  { value: 'trendy', label: '트렌디' },
  { value: 'emotional', label: '감성적' },
  { value: 'informative', label: '정보전달형' },
  { value: 'persuasive', label: '설득형' },
];

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: '입력 내용 따라 자동 감지' },
  { value: 'ko', label: '한국어' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
];

const SUGGESTED_TOPICS = [
  'AI 콘텐츠 자동화의 미래',
  'SNS 마케팅 실전 노하우',
  '개인 브랜딩으로 커리어 성장하기',
  '스타트업 성장 전략 가이드',
  '디지털 노마드 생활 가이드',
];

const WORD_COUNT_MARKS = [500, 1000, 1500, 2000, 3000];

interface BlogResult {
  title: string;
  body: string;
  metaDescription: string;
  tags: string[];
}

interface BlogImage {
  id: string;
  url: string;
  source: 'generate' | 'search' | 'upload' | '';
  label: string;
}

// 보관함에 저장된 카드뉴스 한 벌
type SavedDesign = {
  id: string;
  name: string;
  created_at: string;
  pages_data: DesignPage[];
  pages_count?: number;
};
type DesignPage = {
  id?: string | number;
  title?: string;
  subtitle?: string;
  bullets?: string[];
  blocks?: SlideBlock[];
  bgImage?: string;
  styleVariant?: string;
  noteLabel?: string;
  noteNumber?: string;
};

export default function BlogGeneratorPage() {
  const [topic, setTopic] = useState('');
  const [format, setFormat] = useState('naver');
  const [tone, setTone] = useState('professional');
  const [language, setLanguage] = useState('auto');
  const [targetAudience, setTargetAudience] = useState('');
  const [wordCount, setWordCount] = useState(2000);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [keywordInput, setKeywordInput] = useState('');
  const [refLinks, setRefLinks] = useState<string[]>(['']);
  const [instructions, setInstructions] = useState('');
  const [ctaText, setCtaText] = useState('');
  const [ctaUrl, setCtaUrl] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [result, setResult] = useState<BlogResult | null>(null);
  const [copiedPart, setCopiedPart] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [showRaw, setShowRaw] = useState(false);

  // 이미지 갤러리 슬롯 상태 (1단계 & 2단계)
  const [imageCount, setImageCount] = useState(5);
  const [images, setImages] = useState<BlogImage[]>(() =>
    Array.from({ length: 5 }, (_, i) => ({ id: `img_${i + 1}`, url: '', source: '', label: '' }))
  );

  const [currentPostId, setCurrentPostId] = useState<string | null>(null);

  // 품질 점검 이력을 묶는 키.
  // 아직 저장 안 한 초안도 고쳐 가며 여러 번 채점하므로, 저장 전에도
  // '같은 원고의 이전 점수'를 찾을 수 있어야 한다. 새로 생성할 때마다
  // 새 키를 발급해 다른 원고의 점수와 섞이지 않게 한다.
  const newDraftKey = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `draft_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e9).toString(36)}`;
  const [draftKey, setDraftKey] = useState<string>(newDraftKey);
  const [tagInput, setTagInput] = useState('');

  const [inputMode, setInputMode] = useState<'topic' | 'url' | 'trend' | 'smart' | 'cardnews'>('topic');

  // ── 보관함 카드뉴스로 바로 만들기 ─────────────────────────────
  // 예전에는 편집기에 들어가서 '블로그로 전환'을 눌러야 했다. 글만 쓰려는데
  // 편집기를 거치는 게 번거로워, 여기서 바로 고르게 한다.
  const [designs, setDesigns] = useState<SavedDesign[]>([]);
  const [designsLoading, setDesignsLoading] = useState(false);
  const [pickedDesignId, setPickedDesignId] = useState('');
  const [pickingBusy, setPickingBusy] = useState(false);
  // 하이브리드 카드는 그림 파일이 없어 그때그때 그려서 캡처해야 한다
  const [captureDesign, setCaptureDesign] = useState<SavedDesign | null>(null);
  const captureRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const [trendRecommendations, setTrendRecommendations] = useState<string[]>([]);
  const [isFetchingTrends, setIsFetchingTrends] = useState(false);
  const [smartCategory, setSmartCategory] = useState('부동산');
  const [smartKeyword, setSmartKeyword] = useState('');
  const [personas, setPersonas] = useState<any[]>([]);
  const [selectedPersonaId, setSelectedPersonaId] = useState<string>('none');
  const [urlInput, setUrlInput] = useState('');
  const [isZipDownloading, setIsZipDownloading] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const metaTextareaRef = useRef<HTMLTextAreaElement>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const rawBodyTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (result && resultRef.current) {
      resultRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [result]);

  useEffect(() => {
    const adjustTextareaHeight = (el: HTMLTextAreaElement | null) => {
      if (!el) return;
      if (window.innerWidth < 1024) {
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
      } else {
        el.style.height = '';
      }
    };

    const handleResize = () => {
      adjustTextareaHeight(metaTextareaRef.current);
      adjustTextareaHeight(bodyTextareaRef.current);
      adjustTextareaHeight(rawBodyTextareaRef.current);
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [result?.body, result?.metaDescription, showRaw]);

  const fetchTrendRecommendations = async () => {
    setIsFetchingTrends(true);
    try {
      const res = await fetch('/api/generate/recommend-trends');
      const data = await res.json();
      if (data.trends) setTrendRecommendations(data.trends);
    } catch {
      // Fallback
      setTrendRecommendations(['2026 부동산 전망', 'AI 업무 자동화', '퍼스널 브랜딩', '건강한 식습관', '주간 경제 뉴스', 'MZ세대 소비 트렌드', '인스타그램 알고리즘']);
    } finally {
      setIsFetchingTrends(false);
    }
  };

  useEffect(() => {
    if (inputMode === 'trend') {
      fetchTrendRecommendations();
    }
  }, [inputMode]);

  const updateResultField = (key: keyof BlogResult, value: any) => {
    setResult(prev => {
      if (!prev) return null;
      return { ...prev, [key]: value };
    });
  };

  const addTag = () => {
    const tag = tagInput.trim();
    if (tag && result && !result.tags.includes(tag)) {
      updateResultField('tags', [...result.tags, tag]);
    }
    setTagInput('');
  };

  const removeTag = (tagToRemove: string) => {
    if (result) {
      updateResultField('tags', result.tags.filter(t => t !== tagToRemove));
    }
  };

  // 어느 탭으로 열지 주소로 지정할 수 있게 한다.
  // 대시보드에서 '카드뉴스 → 블로그'로 들어오면 주제 칸이 빈 화면이 아니라
  // 카드뉴스를 고르는 화면이 바로 보여야 한다.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mode = new URLSearchParams(window.location.search).get('mode');
    const allowed = ['topic', 'url', 'trend', 'smart', 'cardnews'] as const;
    if (mode && (allowed as readonly string[]).includes(mode)) {
      setInputMode(mode as typeof allowed[number]);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const searchParams = new URLSearchParams(window.location.search);
    const postId = searchParams.get('postId');
    if (!postId) return;

    const loadPost = async () => {
      try {
        const res = await fetch(`/api/blog-posts/${postId}`);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        if (data.post) {
          const post = data.post;
          setCurrentPostId(post.id);
          setTopic(post.topic || '');
          setFormat(post.format || 'naver');
          setResult({
            title: post.title || '',
            body: post.body || '',
            metaDescription: post.meta_description || '',
            tags: post.tags || []
          });
          if (post.images_data && Array.isArray(post.images_data)) {
            // 밖에서(MCP·스크립트) 저장한 글은 id·label 이 빠져 있다. id 가 없으면 ZIP 만들 때
            // findIndex 가 전부 0번을 돌려줘 파일 이름이 같아지고 한 장만 남는다.
            setImages(post.images_data.map((x: Partial<BlogImage>, i: number) => ({
              id: x.id || `img_${i + 1}`,
              url: x.url || '',
              source: x.source || (x.url ? 'upload' : ''),
              label: x.label || '',
            })));
            setImageCount(post.images_data.length);
          }
        }
      } catch (err: any) {
        console.error('Failed to load blog post:', err);
        alert('블로그 글을 불러오는 데 실패했습니다: ' + err.message);
      }
    };

    loadPost();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.has('postId')) return;

    const rawData = localStorage.getItem('convertSourceBlog');
    if (!rawData) return;

    try {
      const parsed = JSON.parse(rawData);
      if (parsed) {
        if (parsed.content) {
          setTopic(parsed.content);
        }
        if (parsed.images && Array.isArray(parsed.images)) {
          const urls: string[] = parsed.images;
          // 슬롯 수를 카드 장수에 맞춘다. 예전에는 5칸 고정이라
          // 10장짜리 카드뉴스를 가져와도 앞 5장만 들어가고 나머지는 사라졌다.
          // 선택 가능한 범위는 3~10칸이다.
          const count = Math.min(Math.max(urls.length, 3), 10);
          setImageCount(count);
          setImages(Array.from({ length: count }, (_, i) => ({
            id: `img_${i + 1}`,
            url: urls[i] || '',
            source: (urls[i] ? 'upload' : '') as BlogImage['source'],
            label: '',
          })));
        }
      }
    } catch (e) {
      console.error('Failed to parse convertSourceBlog from localStorage:', e);
    } finally {
      localStorage.removeItem('convertSourceBlog');
    }
  }, []);

  // 탭을 처음 열 때만 목록을 가져온다
  useEffect(() => {
    if (inputMode !== 'cardnews' || designs.length > 0 || designsLoading) return;
    setDesignsLoading(true);
    fetch('/api/designs')
      .then(r => r.json())
      .then(d => setDesigns(Array.isArray(d.designs) ? d.designs : []))
      .catch(() => setDesigns([]))
      .finally(() => setDesignsLoading(false));
  }, [inputMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // 고른 카드뉴스를 주제 글 + 그림으로 옮긴다.
  //
  // 그림이 두 갈래다. 사진 배경 카드는 bgImage 주소가 그대로 있지만,
  // 노트·신문 카드는 브라우저가 그때그때 그리므로 저장된 파일이 없다.
  // 후자는 화면 밖에 한 번 그려서 캡처한다.
  const applyDesign = async (list: SavedDesign) => {
    setPickedDesignId(list.id);
    setPickingBusy(true);
    try {
      const d = await loadFullDesign(list);
      const pages = Array.isArray(d.pages_data) ? d.pages_data : [];
      setTopic(pagesToBlogSource(pages));

      const needsCapture = pages.some(p => !p.bgImage?.trim());
      if (needsCapture) {
        setCaptureDesign(d);
        // 화면 밖 카드가 실제로 그려질 때까지 기다린다 (폰트·종이 이미지 포함)
        await new Promise(r => setTimeout(r, 400));
        await document.fonts?.ready;
        await new Promise(r => setTimeout(r, 400));
      }

      const { toCanvas } = await import('html-to-image');
      const urls: string[] = [];
      for (let i = 0; i < pages.length; i++) {
        const stored = pages[i].bgImage;
        if (stored && stored.trim() !== '') { urls.push(stored); continue; }
        const el = captureRefs.current[i];
        if (!el) { urls.push(''); continue; }
        try {
          const canvas = await toCanvas(el, { pixelRatio: 1, cacheBust: false, skipFonts: false });
          urls.push(canvas.toDataURL('image/jpeg', 0.75));
        } catch { urls.push(''); }
      }

      const count = Math.min(Math.max(urls.length, 3), 10);
      setImageCount(count);
      setImages(Array.from({ length: count }, (_, i) => ({
        id: `img_${i + 1}`,
        url: urls[i] || '',
        source: (urls[i] ? 'upload' : '') as BlogImage['source'],
        label: '',
      })));
    } finally {
      setCaptureDesign(null);
      setPickingBusy(false);
    }
  };

  useEffect(() => {
    fetch('/api/brand-persona')
      .then(res => res.json())
      .then(data => {
        if (data.personas && Array.isArray(data.personas)) {
          setPersonas(data.personas);
        }
      })
      .catch(err => console.error('페르소나 목록 로드 실패:', err));
  }, []);

  const handleImageCountChange = (newCount: number) => {
    if (newCount < 3 || newCount > 10) return;
    if (newCount < images.length) {
      const activeDiscarded = images.slice(newCount).some(img => img.url !== '');
      if (activeDiscarded) {
        alert("이미지가 채워진 슬롯이 삭제 범위에 포함되어 있어 개수를 줄일 수 없습니다. 이미지를 먼저 비우거나 더 큰 개수를 선택해주세요.");
        return;
      }
    }
    setImageCount(newCount);
    setImages(prev => {
      if (newCount > prev.length) {
        const added = Array.from({ length: newCount - prev.length }, (_, i) => ({
          id: `img_${prev.length + i + 1}`,
          url: '',
          source: '' as const,
          label: ''
        }));
        return [...prev, ...added];
      } else {
        return prev.slice(0, newCount);
      }
    });
  };

  // 모달 제어 상태 (2단계 & 3단계)
  const [activeSlotIdx, setActiveSlotIdx] = useState<number | null>(null);
  const [activeAction, setActiveAction] = useState<'generate' | 'search' | 'upload' | null>(null);

  const handleOpenAddModal = (index: number, action: 'generate' | 'search' | 'upload') => {
    setActiveSlotIdx(index);
    setActiveAction(action);
  };

  const handleSelectImage = (url: string) => {
    if (activeSlotIdx === null || !activeAction) return;
    setImages(prev => prev.map((img, idx) => idx === activeSlotIdx ? { ...img, url, source: activeAction } : img));
    setActiveSlotIdx(null);
    setActiveAction(null);
  };

  const handleClearSlot = (index: number) => {
    setImages(prev => prev.map((img, idx) => idx === index ? { ...img, url: '', source: '' } : img));
  };

  // 여러 장을 한 번에 넣는다 — 파일 여러 개 선택·폴더 선택·끌어다 놓기가 모두 여기로 온다.
  // 파일 이름 순(1, 2, 10 순서)으로 빈 슬롯부터 채우고, 모자라면 슬롯을 최대 10개까지 늘린다.
  const [bulkProgress, setBulkProgress] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const bulkInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const handleBulkFiles = async (fileList: File[]) => {
    const files = fileList
      .filter(f => f.type.startsWith('image/'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (files.length === 0) {
      if (fileList.length > 0) alert('이미지 파일이 없습니다.');
      return;
    }
    const targets = [
      ...images.map((img, i) => (img.url ? -1 : i)).filter(i => i >= 0),
      ...Array.from({ length: 10 - images.length }, (_, i) => images.length + i),
    ].slice(0, files.length);
    if (files.length > targets.length) {
      alert(`슬롯은 최대 10개라 ${targets.length}장만 넣습니다. (${files.length - targets.length}장 제외)`);
    }
    if (targets.length === 0) return;
    const needed = Math.max(...targets) + 1;
    if (needed > images.length) handleImageCountChange(needed);

    let done = 0;
    setBulkProgress(`올리는 중 0/${targets.length}`);
    await Promise.all(targets.map(async (slot, k) => {
      const url = await uploadImageFile(files[k]);
      setImages(prev => prev.map((img, idx) => idx === slot ? { ...img, url, source: 'upload' } : img));
      setBulkProgress(`올리는 중 ${++done}/${targets.length}`);
    }));
    setBulkProgress('');
  };

  // 라벨 수동 생성, 크롭 및 다운로드 상태와 헬퍼 함수 (3단계)
  const [labelsLoading, setLabelsLoading] = useState(false);
  const [activeCropSlotIdx, setActiveCropSlotIdx] = useState<number | null>(null);

  const handleAutoGenerateLabels = async () => {
    if (!result?.body) return;
    setLabelsLoading(true);
    try {
      const res = await fetch('/api/generate/blog-labels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blogText: result.body, count: imageCount }),
      });
      const data = await res.json();
      if (data.labels) {
        setImages(prev => prev.map((img, i) => ({
          ...img,
          label: data.labels[i] || img.label || `슬롯 ${i + 1}`
        })));
      }
    } catch (err) {
      console.error('Failed to generate labels', err);
    } finally {
      setLabelsLoading(false);
    }
  };

  const handleDownloadSingle = async (url: string, index: number, label: string) => {
    try {
      const proxyUrl = url.startsWith('http') 
        ? `/api/proxy-image?url=${encodeURIComponent(url)}` 
        : url;
      const res = await fetch(proxyUrl);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      const cleanLabel = label.trim() ? label.replace(/[\s\/:*?"<>|]/g, '_') : 'image';
      a.download = `${index + 1}_${cleanLabel}.jpg`;
      a.click();
      URL.revokeObjectURL(blobUrl);
    } catch {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.download = `${index + 1}_${label || 'image'}.jpg`;
      a.click();
    }
  };

  const handleDownloadAll = async () => {
    const activeImages = images.filter(img => img.url !== '');
    if (activeImages.length === 0) {
      alert("다운로드할 이미지가 등록된 슬롯이 없습니다.");
      return;
    }

    try {
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const dd = String(today.getDate()).padStart(2, '0');
      const dateStr = `${yyyy}${mm}${dd}`;

      const zip = new JSZip();

      for (let i = 0; i < activeImages.length; i++) {
        const img = activeImages[i];
        const index = images.findIndex(x => x.id === img.id);
        const imgFileName = buildImageFileName(index, img.label);

        try {
          const proxyUrl = img.url.startsWith('http')
            ? `/api/proxy-image?url=${encodeURIComponent(img.url)}`
            : img.url;
          const res = await fetch(proxyUrl);
          if (!res.ok) throw new Error('Fetch failed');
          const blob = await res.blob();
          zip.file(imgFileName, blob);
        } catch (err) {
          console.error(`Failed to pack image ${imgFileName}:`, err);
        }
      }

      const content = await zip.generateAsync({ type: 'blob' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(content);
      link.download = `${dateStr}_images.zip`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (err: any) {
      alert('이미지 전체 다운로드 실패: ' + err.message);
    }
  };

  const downloadZip = async () => {
    if (!result) return;
    setIsZipDownloading(true);
    try {
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const dd = String(today.getDate()).padStart(2, '0');
      const dateStr = `${yyyy}${mm}${dd}`;

      // 파일 이름과 원고 형식은 lib/blog/zipManifest.ts 가 정한다 —
      // MCP 도구(cardnews_to_blog)가 같은 함수로 같은 ZIP 구성을 돌려준다.
      const baseFileName = buildZipBaseName({ dateStr, topic, title: result.title });

      const zip = new JSZip();

      // 글 내용 구성
      const txtContent = buildManuscriptText({
        title: result.title,
        metaDescription: result.metaDescription,
        tags: result.tags,
        bodyWithTags: withTagLine(result.body, result.tags),
      });

      zip.file(`${baseFileName}.txt`, txtContent);

      // 이미지 추가
      const activeImages = images.filter(img => img.url !== '');
      for (let i = 0; i < activeImages.length; i++) {
        const img = activeImages[i];
        const index = images.findIndex(x => x.id === img.id);
        const imgFileName = buildImageFileName(index, img.label);

        try {
          const proxyUrl = img.url.startsWith('http')
            ? `/api/proxy-image?url=${encodeURIComponent(img.url)}`
            : img.url;
          const res = await fetch(proxyUrl);
          if (!res.ok) throw new Error('Fetch failed');
          const blob = await res.blob();
          zip.file(imgFileName, blob);
        } catch (err) {
          console.error(`Failed to pack image ${imgFileName}:`, err);
        }
      }

      const content = await zip.generateAsync({ type: 'blob' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(content);
      link.download = `${baseFileName}.zip`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (err: any) {
      alert('전체 다운로드 실패: ' + err.message);
    } finally {
      setIsZipDownloading(false);
    }
  };

  const handleSaveCrop = (croppedUrl: string) => {
    if (activeCropSlotIdx === null) return;
    setImages(prev => prev.map((img, idx) => idx === activeCropSlotIdx ? { ...img, url: croppedUrl } : img));
    setActiveCropSlotIdx(null);
  };

  const handleSave = async () => {
    if (!result?.body) return;
    setIsSaving(true);
    try {
      const url = currentPostId ? `/api/blog-posts/${currentPostId}` : '/api/blog-posts';
      const method = currentPostId ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: result.title?.trim() || topic?.trim() || '제목 없는 블로그 글',
          body: withTagLine(result.body, result.tags),
          metaDescription: result.metaDescription,
          tags: result.tags,
          images: images,
          topic: topic,
          format: format
        })
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);

      if (!currentPostId && data.post?.id) {
        setCurrentPostId(data.post.id);
      }

      alert(currentPostId ? '수정되었습니다.' : '저장되었습니다.');
    } catch (e: any) {
      alert('저장 실패: ' + e.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleGenerate = async () => {
    const isSmartMode = inputMode === 'smart';
    const isUrlMode = inputMode === 'url';
    
    let activeTopic = topic;
    if (isSmartMode) {
      activeTopic = smartKeyword;
    } else if (isUrlMode) {
      activeTopic = urlInput;
    }

    if (!activeTopic.trim()) {
      setError(
        isSmartMode
          ? '주제 키워드를 입력해주세요'
          : isUrlMode
          ? '기사 URL을 입력해주세요'
          : '주제를 입력해주세요'
      );
      return;
    }
    setError('');
    setIsGenerating(true);
    setResult(null);

    // 제한이 서버와 화면 양쪽에 있다. 서버 쪽(50초)만 늘렸더니 이번엔
    // 여기서 70초에 끊겨 '응답이 지연되고 있습니다'로 바뀌었을 뿐이었다.
    // 서버가 240초까지 기다리므로 화면도 그보다 조금 뒤에 포기해야
    // 서버가 만든 진짜 이유를 받아 보여줄 수 있다.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 250000);

    try {
      if (isSmartMode) {
        setTopic(smartKeyword);
      } else if (isUrlMode) {
        setTopic(urlInput);
      }

      const res = await fetch('/api/generate/blog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: isUrlMode ? undefined : activeTopic,
          format,
          tone,
          language,
          targetAudience,
          wordCount,
          keywords,
          refLinks: refLinks.filter(l => l.trim()),
          instructions,
          cta: ctaText ? { text: ctaText, url: ctaUrl } : null,
          personaId: selectedPersonaId,
          category: isSmartMode ? smartCategory : undefined,
          sourceUrl: isUrlMode ? urlInput : undefined,
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setResult(data);
      // 새 원고다 — 품질 점수 이력을 이전 원고와 섞지 않는다
      setDraftKey(newDraftKey());

      // 글 생성 후 비동기로 슬롯에 대한 AI 추천 라벨 자동 생성 발동 (3단계)
      fetch('/api/generate/blog-labels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blogText: data.body, count: imageCount }),
      })
        .then(r => r.json())
        .then(labelData => {
          if (labelData.labels && labelData.labels.length > 0) {
            setImages(prev => prev.map((img, i) => ({
              ...img,
              label: labelData.labels[i] || img.label || `슬롯 ${i + 1}`
            })));
          }
        })
        .catch(err => console.error('Auto-label generate failed:', err));
    } catch (e: any) {
      clearTimeout(timeoutId);
      if (e.name === 'AbortError') {
        setError('응답이 지연되고 있습니다. 네트워크 상태를 확인하시거나 잠시 후 다시 시도해주세요.');
      } else {
        setError('생성 실패: ' + e.message);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const copy = (part: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedPart(part);
    setTimeout(() => setCopiedPart(null), 2000);
  };

  const copyAll = () => {
    if (!result) return;
    const full = `[제목]\n${result.title}\n\n[본문]\n${withTagLine(result.body, result.tags)}\n\n[메타설명]\n${result.metaDescription}\n\n[태그]\n${result.tags.join(', ')}`;
    copy('all', full);
  };

  const addKeyword = () => {
    const kw = keywordInput.trim();
    if (kw && !keywords.includes(kw)) {
      setKeywords(prev => [...prev, kw]);
    }
    setKeywordInput('');
  };

  const handleKeywordKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); addKeyword(); }
  };

  const removeKeyword = (kw: string) => setKeywords(prev => prev.filter(k => k !== kw));

  const addRefLink = () => {
    if (refLinks.length < 3) setRefLinks(prev => [...prev, '']);
  };

  const updateRefLink = (i: number, val: string) => {
    // 주소 여러 개를 한 번에 붙여넣으면 칸을 나눠 채운다 (최대 3개)
    const urls = val.split(/\s+/).filter(u => /^https?:\/\//i.test(u));
    if (urls.length > 1) {
      setRefLinks(prev => {
        const next = [...prev.slice(0, i), ...urls, ...prev.slice(i + 1).filter(l => l.trim())];
        if (next.length > 3) alert(`참고 링크는 3개까지라 ${next.length - 3}개는 뺐습니다.`);
        return next.slice(0, 3);
      });
      return;
    }
    setRefLinks(prev => prev.map((l, idx) => idx === i ? val : l));
  };

  const removeRefLink = (i: number) => {
    setRefLinks(prev => prev.filter((_, idx) => idx !== i));
  };

  const selectedFormat = FORMATS.find(f => f.id === format);

  const wordCountLabel = wordCount >= 1000 ? `약 ${(wordCount / 1000).toFixed(wordCount % 1000 === 0 ? 0 : 1)}천자` : `약 ${wordCount}자`;

  return (
    <div className="flex flex-col h-auto lg:h-full min-h-screen lg:min-h-0 bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-4 lg:px-8 py-4 shrink-0">
        <h1 className="text-lg lg:text-xl font-black text-gray-900 flex items-center gap-2 ml-10 lg:ml-0">
          <FileText size={20} className="text-primary-500" /> 블로그 글 자동 생성
        </h1>
        <p className="text-xs lg:text-sm text-gray-500 mt-0.5 ml-10 lg:ml-0">주제만 입력하면 AI가 SEO 최적화 블로그 글을 완성합니다</p>
      </div>

      <div className="flex flex-col lg:flex-row flex-1 overflow-visible lg:overflow-hidden">
        {/* Left: Input */}
        <div className="w-full lg:w-[420px] bg-white border-b lg:border-b-0 lg:border-r border-gray-200 flex flex-col shrink-0">
          <div className="flex-1 lg:overflow-y-auto overflow-visible p-5 space-y-5 lg:h-auto">

            {/* Start Mode Tabs */}
            <div className="flex gap-2.5 mb-5 border-b border-gray-100 overflow-x-auto pb-1 shrink-0">
              <button
                onClick={() => setInputMode('topic')}
                className={`pb-2.5 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
                  inputMode === 'topic' ? 'border-primary-600 text-primary-600 font-extrabold' : 'border-transparent text-gray-400 hover:text-gray-600 font-medium'
                }`}
              >
                📝 주제 입력
              </button>
              <button
                onClick={() => setInputMode('url')}
                className={`pb-2.5 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
                  inputMode === 'url' ? 'border-primary-600 text-primary-600 font-extrabold' : 'border-transparent text-gray-400 hover:text-gray-600 font-medium'
                }`}
              >
                🔗 기사 URL
              </button>
              <button
                onClick={() => setInputMode('trend')}
                className={`pb-2.5 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
                  inputMode === 'trend' ? 'border-primary-600 text-primary-600 font-extrabold' : 'border-transparent text-gray-400 hover:text-gray-600 font-medium'
                }`}
              >
                🔍 트렌드 키워드
              </button>
              <button
                onClick={() => setInputMode('smart')}
                className={`pb-2.5 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
                  inputMode === 'smart' ? 'border-primary-600 text-primary-600 font-extrabold' : 'border-transparent text-gray-400 hover:text-gray-600 font-medium'
                }`}
              >
                ⚡ 자동 생성
              </button>
              <button
                onClick={() => setInputMode('cardnews')}
                className={`pb-2.5 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
                  inputMode === 'cardnews' ? 'border-primary-600 text-primary-600 font-extrabold' : 'border-transparent text-gray-400 hover:text-gray-600 font-medium'
                }`}
              >
                🗂️ 카드뉴스로
              </button>
            </div>

            {/* 브랜드 페르소나 공통 선택 */}
            <div className="bg-gray-50 border border-gray-100 rounded-2xl p-4 shadow-sm space-y-2">
              <label className="block text-xs font-bold text-gray-500 flex items-center gap-1.5">
                <Target size={12} className="text-primary-500" /> 적용할 브랜드 페르소나
              </label>
              {personas.length === 0 ? (
                <div className="text-xs text-gray-400 bg-white rounded-xl p-3 border border-gray-200 flex items-center justify-between">
                  <span>보관된 페르소나가 없습니다. 기본 톤으로 생성됩니다.</span>
                  <a
                    href="/persona"
                    className="text-primary-600 hover:text-primary-700 font-bold ml-2 underline transition-all shrink-0 font-medium"
                  >
                    설정하러 가기
                  </a>
                </div>
              ) : (
                <select
                  value={selectedPersonaId || 'none'}
                  onChange={e => setSelectedPersonaId(e.target.value)}
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-primary-400 focus:border-primary-400 bg-white cursor-pointer hover:border-primary-300 transition-colors font-semibold text-gray-700 shadow-sm"
                >
                  <option value="none">🚫 페르소나 적용 안 함 (일반 글 생성)</option>
                  {personas.map(p => (
                    <option key={p.id} value={p.id}>
                      👤 {p.persona_name || p.brand_name} (@{p.brand_name})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Mode Specific Inputs */}
            {inputMode === 'topic' && (
              <div>
                <label className="block text-sm font-bold text-gray-700 mb-1.5">블로그 주제</label>
                <p className="text-xs text-gray-400 mb-2">주제만 입력하면 AI가 리서치부터 글 작성까지 해드려요</p>
                <textarea
                  value={topic}
                  onChange={e => setTopic(e.target.value)}
                  placeholder="블로그 주제를 입력하세요 (예: AI 콘텐츠 자동화의 미래)"
                  rows={3}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary-300 focus:border-primary-400 outline-none resize-none"
                />
                {/* Suggested topics */}
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {SUGGESTED_TOPICS.map(t => (
                    <button
                      key={t}
                      onClick={() => setTopic(t)}
                      className="text-[11px] px-2.5 py-1 bg-gray-100 hover:bg-primary-50 hover:text-primary-700 text-gray-600 rounded-full transition-colors font-medium"
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {inputMode === 'cardnews' && (
              <div className="space-y-3">
                <div className="flex items-start gap-2.5 bg-primary-50 border border-primary-100 rounded-2xl p-4">
                  <LayoutGrid size={18} className="text-primary-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-black text-base text-gray-900">보관함 카드뉴스로 블로그 만들기</p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      만들어 둔 카드뉴스를 고르면 내용과 카드 그림을 그대로 가져옵니다. 편집기를 거치지 않아도 됩니다.
                    </p>
                  </div>
                </div>

                {designsLoading ? (
                  <div className="flex items-center gap-2 text-sm text-gray-400 p-4">
                    <Loader2 size={15} className="animate-spin" /> 보관함을 불러오는 중…
                  </div>
                ) : designs.length === 0 ? (
                  <div className="text-xs text-gray-400 bg-gray-50 rounded-xl p-4 border border-gray-200 flex items-center justify-between">
                    <span>저장된 카드뉴스가 없습니다.</span>
                    <a href="/cardnews" className="text-primary-600 hover:text-primary-700 font-bold ml-2 underline shrink-0">
                      카드뉴스 만들기
                    </a>
                  </div>
                ) : (
                  <div className="max-h-[340px] overflow-y-auto space-y-1.5 pr-1">
                    {designs.map(d => {
                      const n = d.pages_count ?? (Array.isArray(d.pages_data) ? d.pages_data.length : 0);
                      const picked = pickedDesignId === d.id;
                      return (
                        <button
                          key={d.id}
                          onClick={() => applyDesign(d)}
                          disabled={pickingBusy}
                          className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                            picked
                              ? 'border-primary-400 bg-primary-50'
                              : 'border-gray-200 bg-white hover:border-primary-300 hover:bg-primary-50/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-bold text-gray-800 truncate">{d.name}</span>
                            <span className="text-[11px] text-gray-400 shrink-0">{n}장</span>
                          </div>
                          <div className="text-[11px] text-gray-400 mt-0.5">
                            {new Date(d.created_at).toLocaleDateString('ko-KR')}
                            {picked && pickingBusy && ' · 가져오는 중…'}
                            {picked && !pickingBusy && ' · 가져왔습니다'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {topic && pickedDesignId && !pickingBusy && (
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1.5">가져온 내용 (고쳐도 됩니다)</label>
                    <textarea
                      value={topic}
                      onChange={e => setTopic(e.target.value)}
                      rows={7}
                      className="w-full border border-gray-200 rounded-xl px-4 py-3 text-xs leading-relaxed focus:ring-2 focus:ring-primary-300 focus:border-primary-400 outline-none resize-none"
                    />
                  </div>
                )}
              </div>
            )}

            {inputMode === 'url' && (
              <div className="space-y-4">
                {/* 헤더 */}
                <div className="bg-gradient-to-br from-primary-600 to-indigo-600 rounded-2xl p-5 text-white shadow-sm">
                  <div className="flex items-center gap-2 mb-1">
                    <Link2 size={18} />
                    <p className="font-black text-base">기사 URL로 블로그 생성</p>
                  </div>
                  <p className="text-primary-100 text-xs">참고할 뉴스나 포스팅의 URL을 입력하면 AI가 본문을 크롤링하여 블로그 글을 재구성합니다.</p>
                </div>

                {/* URL 입력란 */}
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1.5">참고 기사 URL</label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={urlInput}
                      onChange={e => setUrlInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && !isGenerating && handleGenerate()}
                      placeholder="https://news.naver.com/..."
                      className="flex-1 px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 focus:border-primary-400"
                    />
                    <button
                      type="button"
                      onClick={handleGenerate}
                      disabled={isGenerating || !urlInput.trim()}
                      className="px-5 py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-xl font-bold text-sm disabled:opacity-40 transition-all flex items-center gap-2 whitespace-nowrap shadow-md"
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 size={15} className="animate-spin" />
                          생성 중...
                        </>
                      ) : (
                        <>
                          <Sparkles size={15} />
                          AI 생성
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {inputMode === 'trend' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1.5">선택된 주제 (또는 직접 입력)</label>
                  <textarea
                    value={topic}
                    onChange={e => setTopic(e.target.value)}
                    placeholder="아래 추천 키워드를 클릭하거나 직접 입력하세요"
                    rows={2}
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary-300 focus:border-primary-400 outline-none resize-none"
                  />
                </div>
                
                <div>
                  <span className="text-xs font-semibold text-gray-500 block mb-2.5">🔥 인기 트렌드 추천 키워드</span>
                  
                  {isFetchingTrends && (
                    <div className="flex items-center gap-1.5 py-3 text-xs text-gray-400 font-semibold justify-center">
                      <Loader2 size={12} className="animate-spin text-primary-500" />
                      <span>추천 키워드를 가져오고 있습니다...</span>
                    </div>
                  )}

                  {!isFetchingTrends && trendRecommendations.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {trendRecommendations.map(tag => (
                        <button
                          key={tag}
                          onClick={() => setTopic(tag)}
                          className="px-3.5 py-2 rounded-full border border-gray-200 text-xs text-gray-600 hover:border-primary-400 hover:text-primary-600 hover:bg-primary-50/20 transition-all bg-white font-medium shadow-sm hover:shadow-md"
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  )}

                  {!isFetchingTrends && trendRecommendations.length === 0 && (
                    <p className="text-xs text-red-500 py-2">추천 데이터를 불러오지 못했습니다. 다시 시도해주세요.</p>
                  )}
                </div>
              </div>
            )}

            {inputMode === 'smart' && (
              <div className="space-y-4">
                {/* 헤더 */}
                <div className="bg-gradient-to-br from-primary-600 to-indigo-600 rounded-2xl p-5 text-white shadow-sm">
                  <div className="flex items-center gap-2 mb-1">
                    <Sparkles size={18} />
                    <p className="font-black text-base">AI 완전 자동 블로그 생성</p>
                  </div>
                  <p className="text-primary-100 text-xs">키워드와 카테고리를 고르고 페르소나를 선택하면 AI가 맞춤형 글을 완성합니다.</p>
                </div>

                {/* 카테고리 선택 */}
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1.5">카테고리</label>
                  <div className="flex flex-wrap gap-1.5">
                    {['부동산', '세금/금융', '재테크', '비즈니스', '라이프스타일', '건강', '교육', 'IT/트렌드'].map(cat => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSmartCategory(cat)}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                          smartCategory === cat
                            ? 'bg-primary-600 text-white border-primary-600 shadow-sm'
                            : 'border-gray-200 text-gray-600 hover:border-primary-300 hover:text-primary-600 bg-white'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>



                {/* 주제 키워드 입력 */}
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1.5">주제 키워드</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={smartKeyword}
                      onChange={e => setSmartKeyword(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && !isGenerating && handleGenerate()}
                      placeholder="예: 다주택자 양도세, 전세사기 예방, 금리 인상"
                      className="flex-1 px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 focus:border-primary-400"
                    />
                    <button
                      type="button"
                      onClick={handleGenerate}
                      disabled={isGenerating || !smartKeyword.trim()}
                      className="px-5 py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-xl font-bold text-sm disabled:opacity-40 transition-all flex items-center gap-2 whitespace-nowrap shadow-md"
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 size={15} className="animate-spin" />
                          생성 중...
                        </>
                      ) : (
                        <>
                          <Sparkles size={15} />
                          AI 생성
                        </>
                      )}
                    </button>
                  </div>
                  {/* 추천 키워드 */}
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {(smartCategory === '부동산' ? ['다주택자 양도세', '재건축 투자 전략', '전세사기 예방법', '청약 당첨 꿀팁', '아파트 시세 분석'] :
                      smartCategory === '세금/금융' ? ['종합소득세 절세', '금융소득 분리과세', '연말정산 전략', '상속세 개편', '증여세 줄이기'] :
                      smartCategory === '재테크' ? ['월급쟁이 재테크', 'ETF 투자 입문', '배당주 포트폴리오', '달러 환전 타이밍', '적금 vs 펀드'] :
                      ['AI 자동화 트렌드', '사이드잡 수익화', '디지털 노마드 준비', '온라인 창업 아이템', '소셜미디어 마케팅']
                    ).map(kw => (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => setSmartKeyword(kw)}
                        className="text-[11px] px-2.5 py-1 bg-gray-50 border border-gray-200 rounded-full text-gray-600 hover:bg-primary-50 hover:border-primary-300 hover:text-primary-600 transition-colors"
                      >
                        {kw}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Platform */}
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-2">블로그 플랫폼</label>
              <div className="grid grid-cols-3 gap-2">
                {FORMATS.map(f => (
                  <button key={f.id} onClick={() => setFormat(f.id)}
                    className={`flex flex-col items-center gap-1.5 px-2 py-3 rounded-xl border-2 text-center transition-all ${format === f.id ? 'border-primary-500 bg-primary-50' : 'border-gray-100 bg-white hover:border-gray-200'}`}>
                    <span className="text-xl">{f.icon}</span>
                    <p className={`text-[11px] font-bold leading-tight ${format === f.id ? 'text-primary-700' : 'text-gray-700'}`}>{f.label}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Language + Tone */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1.5">글 작성 언어</label>
                <select
                  value={language}
                  onChange={e => setLanguage(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-300 outline-none"
                >
                  {LANGUAGE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1.5">글 분위기</label>
                <select
                  value={tone}
                  onChange={e => setTone(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-300 outline-none"
                >
                  {TONE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            </div>

            {/* Advanced settings */}
            <div className="border border-gray-200 rounded-xl overflow-hidden">
              <button
                onClick={() => setShowAdvanced(v => !v)}
                className="w-full flex items-center justify-between px-4 py-3 text-sm font-bold text-gray-700 hover:bg-gray-50 transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Wand2 size={14} className="text-gray-400" />
                  <span>세부 설정</span>
                  <span className="text-[10px] text-gray-400 font-normal">언어, 분위기, 키워드 등 커스터마이즈</span>
                </div>
                {showAdvanced ? <ChevronUp size={14} className="text-gray-400" /> : <ChevronDown size={14} className="text-gray-400" />}
              </button>

              {showAdvanced && (
                <div className="p-4 border-t border-gray-100 space-y-4">
                  {/* Target audience */}
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-bold text-gray-600 mb-1.5">
                      <Target size={12} /> 대상 독자 (선택)
                    </label>
                    <input
                      type="text"
                      value={targetAudience}
                      onChange={e => setTargetAudience(e.target.value)}
                      placeholder="예: SNS 마케팅을 시작하는 소상공인"
                      className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-300 outline-none"
                    />
                  </div>

                  {/* Word count */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="flex items-center gap-1.5 text-xs font-bold text-gray-600">
                        <AlignLeft size={12} /> 원하는 분량
                      </label>
                      <span className="text-xs font-bold text-primary-600">{wordCountLabel} 분량</span>
                    </div>
                    <input
                      type="range"
                      min={500}
                      max={3000}
                      step={500}
                      value={wordCount}
                      onChange={e => setWordCount(Number(e.target.value))}
                      className="w-full accent-primary-600"
                    />
                    <div className="flex justify-between text-[10px] text-gray-400 mt-0.5">
                      {WORD_COUNT_MARKS.map(m => <span key={m}>{m >= 1000 ? `${m / 1000}천` : m}</span>)}
                    </div>
                  </div>

                  {/* Search keywords */}
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-bold text-gray-600 mb-1.5">
                      <Hash size={12} /> 검색 키워드 (선택)
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={keywordInput}
                        onChange={e => setKeywordInput(e.target.value)}
                        onKeyDown={handleKeywordKey}
                        placeholder="키워드 입력 후 Enter"
                        className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-300 outline-none"
                      />
                      <button onClick={addKeyword} className="px-3 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg text-xs font-bold text-gray-600 transition-colors">추가</button>
                    </div>
                    {keywords.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {keywords.map(kw => (
                          <span key={kw} className="flex items-center gap-1 text-[11px] px-2 py-0.5 bg-primary-50 text-primary-700 border border-primary-200 rounded-full font-medium">
                            #{kw}
                            <button onClick={() => removeKeyword(kw)} className="hover:text-red-500 transition-colors"><X size={10} /></button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Reference links */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="flex items-center gap-1.5 text-xs font-bold text-gray-600">
                        <Link2 size={12} /> 참고 링크 (선택, 최대 3개)
                      </label>
                      {refLinks.length < 3 && (
                        <button onClick={addRefLink} className="flex items-center gap-0.5 text-[11px] text-primary-600 font-bold hover:text-primary-700">
                          <Plus size={11} /> URL
                        </button>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {refLinks.map((link, i) => (
                        <div key={i} className="flex gap-1.5">
                          <input
                            type="url"
                            value={link}
                            onChange={e => updateRefLink(i, e.target.value)}
                            placeholder="https://example.com"
                            className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-300 outline-none"
                          />
                          {refLinks.length > 1 && (
                            <button onClick={() => removeRefLink(i)} className="px-2 text-gray-400 hover:text-red-500 transition-colors"><X size={14} /></button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Additional instructions */}
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-bold text-gray-600 mb-1.5">
                      <MessageSquare size={12} /> 추가 지시사항 (선택)
                    </label>
                    <textarea
                      value={instructions}
                      onChange={e => setInstructions(e.target.value)}
                      placeholder="꼭 다뤄야 할 내용, 피해야 할 내용, 제품/서비스 언급 등"
                      rows={2}
                      className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-300 outline-none resize-none"
                    />
                  </div>

                  {/* CTA */}
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1.5">행동 유도 CTA (선택)</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={ctaText}
                        onChange={e => setCtaText(e.target.value)}
                        placeholder="예: 무료로 시작하기"
                        className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-300 outline-none"
                      />
                      <input
                        type="url"
                        value={ctaUrl}
                        onChange={e => setCtaUrl(e.target.value)}
                        placeholder="https://your-site.com"
                        className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-300 outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {error && <p className="text-sm text-red-500 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
          </div>

          <div className="p-4 pb-24 lg:pb-4 border-t border-gray-100">
            <button
              onClick={handleGenerate}
              disabled={isGenerating || (inputMode === 'smart' ? !smartKeyword.trim() : inputMode === 'url' ? !urlInput.trim() : !topic.trim())}
              className="w-full flex items-center justify-center gap-2 py-3.5 bg-primary-600 hover:bg-primary-700 disabled:bg-gray-200 disabled:text-gray-400 text-white rounded-xl text-sm font-bold transition-all shadow-sm"
            >
              {isGenerating ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
              {/* 예전 '15-30초'는 Gemini가 쓰던 시절 숫자다. 지금은 OpenRouter가
                  쓰고 3천자에 60초 넘게 걸려, 그 표시를 보면 멈춘 줄 안다. */}
              {isGenerating ? '생성 중... (1~2분)' : '글 생성 시작'}
            </button>
            {(inputMode === 'smart' ? !smartKeyword.trim() : inputMode === 'url' ? !urlInput.trim() : !topic.trim()) && (
              <p className="text-center text-xs text-gray-400 mt-2">주제를 입력해주세요</p>
            )}
          </div>
        </div>

        {/* Right: Result */}
        <div ref={resultRef} className="flex-1 lg:overflow-y-auto overflow-visible p-6 pb-24 lg:pb-6 lg:h-auto">
          {error && !result && !isGenerating && (
            <div className="flex flex-col items-center justify-center h-full text-center max-w-md mx-auto py-10">
              <div className="bg-red-50 border border-red-200 rounded-2xl p-6 shadow-sm w-full">
                <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-3">
                  <X size={20} className="text-red-600" />
                </div>
                <p className="font-bold text-red-800 text-sm mb-1.5">글 생성 실패</p>
                <p className="text-xs text-red-600 leading-relaxed mb-5">{error}</p>
                <button
                  onClick={handleGenerate}
                  className="w-full py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center justify-center gap-1.5"
                >
                  <Sparkles size={12} />
                  다시 시도하기
                </button>
              </div>
            </div>
          )}

          {!result && !isGenerating && !error && (
            <div className="flex flex-col items-center justify-center h-full text-center text-gray-400 gap-3">
              <div className="w-16 h-16 bg-gray-100 rounded-2xl flex items-center justify-center">
                <FileText size={28} className="text-gray-300" />
              </div>
              <div>
                <p className="font-bold text-gray-500">왼쪽에 블로그 주제를 입력하고</p>
                <p className="text-sm mt-1">플랫폼을 선택한 후 생성해주세요</p>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3 max-w-sm w-full">
                {[
                  { icon: '🎯', label: '주제 입력', desc: '한 문장이면 충분' },
                  { icon: '⚙️', label: '세부 설정', desc: '톤, 키워드, 분량' },
                  { icon: '✨', label: 'AI 생성', desc: 'SEO 최적화 완성' },
                ].map(s => (
                  <div key={s.label} className="bg-white rounded-xl border border-gray-100 p-3 text-center">
                    <div className="text-2xl mb-1">{s.icon}</div>
                    <p className="text-xs font-bold text-gray-700">{s.label}</p>
                    <p className="text-[10px] text-gray-400 mt-0.5">{s.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {isGenerating && (
            <div className="flex flex-col items-center justify-center h-full gap-4 text-gray-400">
              <div className="relative">
                <Loader2 size={36} className="animate-spin text-primary-400" />
              </div>
              <div className="text-center">
                <p className="text-sm font-bold text-gray-600">AI가 블로그 글을 작성 중입니다...</p>
                <p className="text-xs mt-1">리서치 → 구성 → 본문 작성 → SEO 최적화</p>
              </div>
              <div className="flex gap-1.5 mt-2">
                {['주제 분석', '구조 설계', '본문 작성', 'SEO 적용'].map(step => (
                  <span key={step} className="text-[10px] px-2 py-1 bg-primary-50 text-primary-600 rounded-full font-medium">{step}</span>
                ))}
              </div>
            </div>
          )}

          {result && (
            <div className="max-w-2xl space-y-4">
              {/* Top actions */}
              <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xl">{selectedFormat?.icon}</span>
                  <span className="font-bold text-gray-700 text-sm">{selectedFormat?.label}</span>
                  <span className="text-xs text-gray-400">· {result.body.length}자</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto justify-end">
                  <button
                    onClick={downloadZip}
                    disabled={isZipDownloading}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold bg-indigo-50 hover:bg-indigo-100 disabled:bg-gray-200 disabled:text-gray-400 text-indigo-700 transition-all shadow-sm"
                  >
                    {isZipDownloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                    {isZipDownloading ? '압축 중...' : '전체 다운로드'}
                  </button>
                  <button
                    onClick={handleSave}
                    disabled={isSaving}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold bg-primary-600 hover:bg-primary-700 disabled:bg-gray-200 disabled:text-gray-400 text-white transition-all shadow-sm"
                  >
                    {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                    {isSaving ? '저장 중...' : '저장하기'}
                  </button>
                  <button
                    onClick={copyAll}
                    className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold transition-all ${copiedPart === 'all' ? 'bg-green-500 text-white' : 'bg-primary-50 text-primary-700 hover:bg-primary-100'}`}
                  >
                    {copiedPart === 'all' ? <CheckCheck size={14} /> : <Copy size={14} />}
                    {copiedPart === 'all' ? '복사됨!' : '전체 복사'}
                  </button>
                </div>
              </div>

              {/* 이 원고의 수치. 세면 나오는 값이라 AI 없이 즉시 보여준다 —
                  본문을 고치면 바로 따라 움직인다. */}
              <ManuscriptMetrics
                title={result.title}
                body={result.body}
                tags={result.tags}
                images={images}
              />

              {/* Title */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-bold text-gray-400 uppercase">제목 (SEO 최적화)</p>
                  <button onClick={() => copy('title', result.title)}
                    className={`flex items-center gap-1 text-xs px-2 py-1 rounded-lg ${copiedPart === 'title' ? 'text-green-600' : 'text-gray-400 hover:text-gray-600'}`}>
                    {copiedPart === 'title' ? <CheckCheck size={11} /> : <Copy size={11} />} 복사
                  </button>
                </div>
                <input
                  type="text"
                  value={result.title}
                  onChange={e => updateResultField('title', e.target.value)}
                  className="w-full font-bold text-gray-800 text-base border-b border-transparent focus:border-primary-400 outline-none bg-transparent py-1 transition-all"
                  placeholder="제목을 입력하세요"
                />
              </div>

              {/* Meta */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-bold text-gray-400 uppercase">메타 설명 ({result.metaDescription.length}자)</p>
                  <button onClick={() => copy('meta', result.metaDescription)}
                    className={`flex items-center gap-1 text-xs px-2 py-1 rounded-lg ${copiedPart === 'meta' ? 'text-green-600' : 'text-gray-400 hover:text-gray-600'}`}>
                    {copiedPart === 'meta' ? <CheckCheck size={11} /> : <Copy size={11} />} 복사
                  </button>
                </div>
                <textarea
                  ref={metaTextareaRef}
                  value={result.metaDescription}
                  onChange={e => {
                    updateResultField('metaDescription', e.target.value);
                    if (metaTextareaRef.current && window.innerWidth < 1024) {
                      metaTextareaRef.current.style.height = 'auto';
                      metaTextareaRef.current.style.height = `${metaTextareaRef.current.scrollHeight}px`;
                    }
                  }}
                  rows={2}
                  className="w-full text-sm text-gray-600 border-b border-transparent focus:border-primary-400 outline-none bg-transparent py-1 resize-none transition-all overflow-y-hidden lg:overflow-y-auto"
                  placeholder="메타 설명을 입력하세요"
                />
              </div>

              {/* Body */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-bold text-gray-400 uppercase">본문 ({result.body.length}자)</p>
                  <div className="flex items-center gap-2">
                    <button onClick={() => setShowRaw(v => !v)} className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600 px-2 py-1 rounded-lg hover:bg-gray-100">
                      {showRaw ? '미리보기' : '원문 보기'} <ChevronDown size={11} />
                    </button>
                    <button onClick={() => copy('body', withTagLine(result.body, result.tags))}
                      className={`flex items-center gap-1 text-xs px-2 py-1 rounded-lg ${copiedPart === 'body' ? 'text-green-600' : 'text-gray-400 hover:text-gray-600'}`}>
                      {copiedPart === 'body' ? <CheckCheck size={11} /> : <Copy size={11} />} 복사
                    </button>
                  </div>
                </div>
                {showRaw ? (
                  <textarea
                    ref={rawBodyTextareaRef}
                    value={result.body}
                    onChange={e => {
                      updateResultField('body', e.target.value);
                      if (rawBodyTextareaRef.current && window.innerWidth < 1024) {
                        rawBodyTextareaRef.current.style.height = 'auto';
                        rawBodyTextareaRef.current.style.height = `${rawBodyTextareaRef.current.scrollHeight}px`;
                      }
                    }}
                    rows={20}
                    className="w-full text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg p-3 resize-y font-mono outline-none focus:border-primary-400 focus:ring-1 focus:ring-primary-400 lg:overflow-y-auto overflow-y-hidden"
                  />
                ) : (
                  <textarea
                    ref={bodyTextareaRef}
                    value={result.body}
                    onChange={e => {
                      updateResultField('body', e.target.value);
                      if (bodyTextareaRef.current && window.innerWidth < 1024) {
                        bodyTextareaRef.current.style.height = 'auto';
                        bodyTextareaRef.current.style.height = `${bodyTextareaRef.current.scrollHeight}px`;
                      }
                    }}
                    className="w-full text-sm text-gray-700 leading-relaxed bg-transparent border-0 border-b border-transparent focus:border-primary-400 focus:ring-0 outline-none resize-y min-h-[400px] font-sans overflow-y-hidden lg:overflow-y-auto"
                    placeholder="본문 내용을 입력하세요"
                  />
                )}
              </div>

              {/* Tags */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-bold text-gray-400 uppercase">태그</p>
                  <button onClick={() => copy('tags', result.tags.map(t => `#${t}`).join(' '))}
                    className={`flex items-center gap-1 text-xs px-2 py-1 rounded-lg ${copiedPart === 'tags' ? 'text-green-600' : 'text-gray-400 hover:text-gray-600'}`}>
                    {copiedPart === 'tags' ? <CheckCheck size={11} /> : <Copy size={11} />} 복사
                  </button>
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  {result.tags.map(tag => (
                    <span key={tag} className="flex items-center gap-1.5 px-2.5 py-1 bg-primary-50 text-primary-700 border border-primary-200 rounded-full text-xs font-medium">
                      #{tag}
                      <button onClick={() => removeTag(tag)} className="hover:text-red-500 transition-colors"><X size={10} /></button>
                    </span>
                  ))}
                  <input
                    type="text"
                    value={tagInput}
                    onChange={e => setTagInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                    placeholder="+ 태그 추가 (Enter)"
                    className="border border-dashed border-gray-200 rounded-full px-3 py-0.5 text-xs text-gray-500 hover:border-primary-300 focus:border-primary-400 outline-none w-32 transition-all bg-transparent"
                  />
                </div>
              </div>

              {/* 발행 전 품질 점검. 우리는 글을 직접 만들므로 발행 전에 볼 수 있다 —
                  URL을 넣어야 하는 사후 분석 도구가 구조적으로 못 하는 자리다. */}
              <QualityPanel
                title={result.title}
                body={withTagLine(result.body, result.tags)}
                tags={result.tags}
                images={images}
                draftKey={draftKey}
                blogPostId={currentPostId}
              />

              {/* 이미지 갤러리 섹션 (1단계 & 3단계 통합) */}
              <div
                className={`bg-white rounded-2xl border shadow-sm p-5 space-y-4 transition-colors ${isDragOver ? 'border-primary-400 ring-2 ring-primary-300 bg-primary-50/40' : 'border-gray-100'}`}
                onDragOver={e => {
                  if (!e.dataTransfer.types.includes('Files')) return;
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={e => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragOver(false);
                }}
                onDrop={async e => {
                  if (!e.dataTransfer.types.includes('Files')) return;
                  e.preventDefault();
                  setIsDragOver(false);
                  if (bulkProgress) return;
                  handleBulkFiles(await filesFromDrop(e.dataTransfer));
                }}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-gray-800 text-sm flex items-center gap-1.5">
                      <ImageIcon size={16} className="text-primary-500" /> 이미지 갤러리
                    </h3>
                    <p className="text-[11px] text-gray-400">
                      {bulkProgress
                        ? <span className="text-primary-600 font-bold">{bulkProgress}</span>
                        : '사진 여러 장이나 폴더를 이 칸으로 끌어다 놓으면 빈 슬롯부터 채웁니다'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={bulkInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      hidden
                      onChange={e => { handleBulkFiles([...(e.target.files ?? [])]); e.target.value = ''; }}
                    />
                    <input
                      ref={el => { folderInputRef.current = el; el?.setAttribute('webkitdirectory', ''); }}
                      type="file"
                      hidden
                      onChange={e => { handleBulkFiles([...(e.target.files ?? [])]); e.target.value = ''; }}
                    />
                    <button
                      onClick={() => bulkInputRef.current?.click()}
                      disabled={!!bulkProgress}
                      className="px-2.5 py-1 bg-white border border-gray-200 hover:bg-gray-50 disabled:opacity-50 text-gray-700 rounded-lg text-xs font-bold transition-colors flex items-center gap-1"
                    >
                      <Upload size={12} /> 여러 장 올리기
                    </button>
                    <button
                      onClick={() => folderInputRef.current?.click()}
                      disabled={!!bulkProgress}
                      className="px-2.5 py-1 bg-white border border-gray-200 hover:bg-gray-50 disabled:opacity-50 text-gray-700 rounded-lg text-xs font-bold transition-colors flex items-center gap-1"
                    >
                      <Upload size={12} /> 폴더 올리기
                    </button>
                    <button
                      onClick={handleAutoGenerateLabels}
                      disabled={labelsLoading || !result?.body}
                      className="px-2.5 py-1 bg-primary-50 hover:bg-primary-100 disabled:opacity-50 text-primary-700 rounded-lg text-xs font-bold transition-colors flex items-center gap-1"
                    >
                      {labelsLoading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                      AI 라벨 자동 추천
                    </button>
                    <button
                      onClick={handleDownloadAll}
                      className="px-2.5 py-1 bg-gray-800 hover:bg-gray-900 text-white rounded-lg text-xs font-bold transition-colors flex items-center gap-1"
                    >
                      <Download size={12} /> 전체 다운로드
                    </button>
                    <div className="flex items-center gap-1.5 border-l border-gray-200 pl-2">
                      <span className="text-xs text-gray-500 font-semibold">슬롯:</span>
                      <select
                        value={imageCount}
                        onChange={e => handleImageCountChange(Number(e.target.value))}
                        className="border border-gray-200 rounded-lg px-2 py-1 text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-primary-300 bg-white"
                      >
                        {Array.from({ length: 8 }, (_, i) => i + 3).map(num => (
                          <option key={num} value={num}>{num}개</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {images.map((img, index) => {
                    const hasImage = img.url !== '';
                    return (
                      <div key={img.id} className="flex flex-col space-y-1">
                        <div
                          className="aspect-square bg-gray-50 rounded-xl border-2 border-dashed border-gray-200 flex flex-col items-center justify-center relative overflow-hidden transition-all group shadow-sm bg-cover bg-center"
                          style={hasImage ? { backgroundImage: `url(${img.url})` } : undefined}
                        >
                          {/* 슬롯 번호 배지 */}
                          <span className="absolute top-2 left-2 bg-gray-900/60 text-white text-[10px] font-black w-5 h-5 rounded-full flex items-center justify-center z-10 backdrop-blur-sm">
                            {index + 1}
                          </span>

                          {hasImage ? (
                            /* 이미지가 채워진 상태 */
                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1.5 p-2">
                              <span className="text-[9px] text-white/90 font-medium capitalize mb-0.5 bg-black/30 px-1.5 py-0.5 rounded-full text-center truncate max-w-full">
                                {img.source === 'generate' ? 'AI 생성' : img.source === 'search' ? '스톡 검색' : '직접 업로드'}
                              </span>
                              <div className="grid grid-cols-2 gap-1 w-full z-10">
                                <button
                                  onClick={() => handleOpenAddModal(index, img.source || 'search')}
                                  className="py-1 bg-white hover:bg-gray-100 text-gray-800 rounded-lg text-[9px] font-bold transition-colors flex items-center justify-center gap-0.5"
                                >
                                  <RefreshCw size={9} /> 교체
                                </button>
                                <button
                                  onClick={() => setActiveCropSlotIdx(index)}
                                  className="py-1 bg-white hover:bg-gray-100 text-gray-800 rounded-lg text-[9px] font-bold transition-colors flex items-center justify-center gap-0.5"
                                >
                                  <Crop size={9} /> 크롭
                                </button>
                              </div>
                              <div className="grid grid-cols-2 gap-1 w-full z-10">
                                <button
                                  onClick={() => handleDownloadSingle(img.url, index, img.label)}
                                  className="py-1 bg-gray-800 hover:bg-gray-950 text-white rounded-lg text-[9px] font-bold transition-colors flex items-center justify-center gap-0.5"
                                >
                                  <Download size={9} /> 저장
                                </button>
                                <button
                                  onClick={() => handleClearSlot(index)}
                                  className="py-1 bg-red-600 hover:bg-red-700 text-white rounded-lg text-[9px] font-bold transition-colors flex items-center justify-center"
                                  title="비우기"
                                >
                                  <Trash2 size={9} /> 비우기
                                </button>
                              </div>
                            </div>
                          ) : (
                            /* 이미지가 빈 상태 */
                            <>
                              <div className="flex flex-col items-center justify-center text-center space-y-1.5 mt-2 px-2">
                                <div className="w-8 h-8 rounded-lg bg-gray-100 flex items-center justify-center text-gray-400 group-hover:text-primary-500 transition-colors">
                                  <ImageIcon size={16} />
                                </div>
                                <div className="space-y-0.5">
                                  <p className="text-[10.5px] font-bold text-gray-600">이미지 추가</p>
                                  <p className="text-[9px] text-gray-400">슬롯 준비됨</p>
                                </div>
                              </div>

                              <div className="w-full grid grid-cols-3 gap-1 mt-auto p-2 border-t border-gray-100 bg-white animate-fade-in">
                                <button
                                  onClick={() => handleOpenAddModal(index, 'generate')}
                                  className="py-1 text-[9px] font-bold bg-primary-50 text-primary-700 border border-primary-100 rounded hover:bg-primary-100 transition-colors text-center"
                                  title="AI 이미지 생성"
                                >
                                  생성
                                </button>
                                <button
                                  onClick={() => handleOpenAddModal(index, 'search')}
                                  className="py-1 text-[9px] font-bold bg-gray-50 text-gray-700 border border-gray-200 rounded hover:bg-gray-100 transition-colors text-center"
                                  title="스톡 이미지 검색"
                                >
                                  검색
                                </button>
                                <button
                                  onClick={() => handleOpenAddModal(index, 'upload')}
                                  className="py-1 text-[9px] font-bold bg-gray-50 text-gray-700 border border-gray-200 rounded hover:bg-gray-100 transition-colors text-center"
                                  title="이미지 파일 업로드"
                                >
                                  업로드
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                        {/* 직접 수정 가능한 섹션 라벨 인풋창 (3단계) */}
                        <input
                          type="text"
                          value={img.label}
                          onChange={e => {
                            const val = e.target.value;
                            setImages(prev => prev.map((x, idx) => idx === index ? { ...x, label: val } : x));
                          }}
                          placeholder={`슬롯 ${index + 1} 라벨 입력`}
                          className="w-full text-[10px] border border-gray-200 rounded-lg px-2 py-1 text-center outline-none focus:ring-2 focus:ring-primary-300 bg-white font-semibold text-gray-700"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 이미지 추가 모달 팝업 */}
              {activeAction !== null && activeSlotIdx !== null && (
                <ImageAddModal
                  actionType={activeAction}
                  blogText={result?.body || ''}
                  slotLabel={images[activeSlotIdx]?.label}
                  onSelect={handleSelectImage}
                  onClose={() => { setActiveSlotIdx(null); setActiveAction(null); }}
                />
              )}

              {/* 크롭 모달 팝업 (3단계) */}
              {activeCropSlotIdx !== null && (
                <CropModal
                  imageSrc={images[activeCropSlotIdx]?.url || ''}
                  onSave={handleSaveCrop}
                  onClose={() => setActiveCropSlotIdx(null)}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* 캡처용 화면 밖 영역.
          노트·신문 카드는 저장된 그림 파일이 없어 여기서 한 번 그려 캡처한다.
          420px는 렌더러들이 쓰는 기준 폭이고, 4:5 비율이라 높이는 525px. */}
      {captureDesign && (
        <div style={{ position: 'fixed', left: -99999, top: 0, pointerEvents: 'none', zIndex: -1 }}>
          {(captureDesign.pages_data || []).map((pg, i) => (
            <div
              key={i}
              ref={el => { captureRefs.current[i] = el; }}
              style={{ width: 420, height: 525, position: 'relative', overflow: 'hidden' }}
            >
              {pg.styleVariant === 'hybridPaper' ? (
                <NewspaperRenderer
                  blocks={pg.blocks || []}
                  scale={1}
                  index={i}
                  noteLabel={pg.noteLabel}
                  noteNumber={pg.noteNumber}
                />
              ) : (
                <HybridRenderer
                  blocks={pg.blocks || []}
                  scale={1}
                  index={i}
                  noteLabel={pg.noteLabel}
                  noteNumber={pg.noteNumber}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// 블로그용 이미지 추가 모달 (2단계 & 3단계 커스텀 복제 구현)
function ImageAddModal({
  actionType,
  blogText,
  slotLabel,
  onSelect,
  onClose,
}: {
  actionType: 'generate' | 'search' | 'upload';
  blogText: string;
  slotLabel?: string;
  onSelect: (url: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'search' | 'generate' | 'upload'>(actionType);
  const [hasApiKey, setHasApiKey] = useState(true);

  useEffect(() => {
    fetch('/api/generate/ai-image')
      .then(res => res.json())
      .then(data => {
        if (typeof data.hasKey === 'boolean') {
          setHasApiKey(data.hasKey);
        }
      })
      .catch(err => console.error('이미지 생성 키 확인 실패:', err));
  }, []);
  
  // 1. 검색 상태
  const [searchQuery, setSearchQuery] = useState(slotLabel ? slotLabel.replace(/.*-\s*/, '') : '');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchPhotos, setSearchPhotos] = useState<string[]>([]);
  const [searchProvider, setSearchProvider] = useState<'unsplash' | 'pexels'>('unsplash');
  const [recommendLoading, setRecommendLoading] = useState(false);

  // 2. AI 생성 상태
  const [aiPrompt, setAiPrompt] = useState(slotLabel ? `A professional photo of ${slotLabel.replace(/.*-\s*/, '')}, high quality, beautiful lighting` : '');
  const [aiRatio, setAiRatio] = useState('1:1');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiGeneratedUrls, setAiGeneratedUrls] = useState<string[]>([]);
  const [aiError, setAiError] = useState('');
  const [promptSuggestLoading, setPromptSuggestLoading] = useState(false);

  // AI 프롬프트 추천 (새로운 /api/suggest-image-prompt 라우트 호출)
  const handleRecommendPrompt = async () => {
    if (!blogText.trim()) return;
    setPromptSuggestLoading(true);
    try {
      const res = await fetch('/api/suggest-image-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blogText, slotLabel }),
      });
      const data = await res.json();
      if (data.prompt) {
        setAiPrompt(data.prompt);
      }
    } catch (err) {
      console.error('Failed to suggest prompt:', err);
    } finally {
      setPromptSuggestLoading(false);
    }
  };

  // 3. 업로드 상태
  const [uploadLoading, setUploadLoading] = useState(false);

  // AI 검색어 추천 (3단계: slotLabel 힌트 연결)
  const handleRecommendKeyword = async () => {
    if (!blogText.trim()) return;
    setRecommendLoading(true);
    try {
      const res = await fetch('/api/suggest-image-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          cardContent: slotLabel 
            ? `[슬롯 라벨(우선순위)]: ${slotLabel}\n\n[블로그 본문 참고]: ${blogText.slice(0, 800)}`
            : blogText.slice(0, 1000)
        }),
      });
      const data = await res.json();
      if (data.query) {
        setSearchQuery(data.query);
        handleSearch(data.query, searchProvider);
      }
    } catch {
      // ignore
    } finally {
      setRecommendLoading(false);
    }
  };

  // 스톡 이미지 검색
  const handleSearch = async (query: string, provider: 'unsplash' | 'pexels') => {
    if (!query.trim()) return;
    setSearchLoading(true);
    try {
      if (provider === 'unsplash') {
        const res = await fetch(`/api/images/search?query=${encodeURIComponent(query)}&per_page=9&page=1`);
        const data = await res.json();
        setSearchPhotos((data.photos || []).map((p: any) => p.urls?.regular || p.url));
      } else {
        const res = await fetch(`/api/pexels?query=${encodeURIComponent(query)}&page=1&per_page=9`);
        const data = await res.json();
        setSearchPhotos((data.photos || []).map((p: any) => p.src?.large || p.url));
      }
    } catch {
      // ignore
    } finally {
      setSearchLoading(false);
    }
  };

  // AI 이미지 생성
  const handleAiGenerate = async () => {
    if (!aiPrompt.trim() || aiGenerating) return;
    setAiGenerating(true);
    setAiError('');
    setAiGeneratedUrls([]);
    try {
      const res = await fetch('/api/generate/ai-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiPrompt, ratio: aiRatio, count: 1 }),
      });
      const data = await res.json();
      if (data.error) {
        setAiError(data.error);
        return;
      }
      setAiGeneratedUrls(data.urls || []);
    } catch (e: any) {
      setAiError(e.message || 'AI 생성 실패');
    } finally {
      setAiGenerating(false);
    }
  };

  // 파일 직접 업로드
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadLoading(true);
    try {
      onSelect(await uploadImageFile(file));
    } finally {
      setUploadLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[85vh] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 shrink-0">
          <h3 className="font-bold text-gray-800 text-sm flex items-center gap-1.5">
            <ImageIcon size={16} className="text-primary-500" /> 이미지 라이브러리 추가
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition-colors">
            <X size={16} />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-gray-100 shrink-0">
          {(['search', 'generate', 'upload'] as const).map(t => {
            const label = t === 'search' ? '스톡 검색' : t === 'generate' ? 'AI 이미지 생성' : '직접 업로드';
            return (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`flex-1 py-3 text-xs font-bold border-b-2 text-center transition-colors ${tab === t ? 'border-primary-500 text-primary-600' : 'border-transparent text-gray-400 hover:text-gray-600 bg-gray-50/30'}`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 min-h-[300px]">
          {tab === 'search' && (
            <div className="space-y-4">
              <div className="flex gap-2 items-center justify-between">
                <button
                  onClick={handleRecommendKeyword}
                  disabled={recommendLoading}
                  className="flex items-center gap-1 px-3 py-2 bg-primary-50 hover:bg-primary-100 text-primary-700 rounded-lg text-xs font-bold transition-all disabled:opacity-60"
                >
                  {recommendLoading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                  AI 추천 검색어 {slotLabel && `(${slotLabel.slice(0, 10)}...)`}
                </button>
                <div className="flex border border-gray-200 rounded-lg overflow-hidden text-xs">
                  <button onClick={() => { setSearchProvider('unsplash'); setSearchPhotos([]); handleSearch(searchQuery, 'unsplash'); }} className={`px-2.5 py-1.5 font-bold ${searchProvider === 'unsplash' ? 'bg-gray-800 text-white' : 'bg-gray-50 text-gray-500 hover:bg-gray-100'}`}>Unsplash</button>
                  <button onClick={() => { setSearchProvider('pexels'); setSearchPhotos([]); handleSearch(searchQuery, 'pexels'); }} className={`px-2.5 py-1.5 font-bold ${searchProvider === 'pexels' ? 'bg-gray-800 text-white' : 'bg-gray-50 text-gray-500 hover:bg-gray-100'}`}>Pexels</button>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSearch(searchQuery, searchProvider); }}
                  placeholder="영어 키워드 권장 (예: business workspace)"
                  className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-primary-300 outline-none"
                />
                <button
                  onClick={() => handleSearch(searchQuery, searchProvider)}
                  disabled={searchLoading}
                  className="px-4 py-2 bg-gray-800 hover:bg-gray-950 text-white rounded-lg text-xs font-bold transition-colors disabled:opacity-60 flex items-center gap-1"
                >
                  {searchLoading ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
                  검색
                </button>
              </div>

              {searchLoading && searchPhotos.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-gray-400 gap-2">
                  <Loader2 size={24} className="animate-spin text-primary-400" />
                  <p className="text-xs">스톡 이미지를 검색 중입니다...</p>
                </div>
              ) : searchPhotos.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  {searchPhotos.map((url, i) => (
                    <button
                      key={i}
                      onClick={() => onSelect(url)}
                      className="aspect-square rounded-lg overflow-hidden border border-gray-100 hover:border-primary-500 transition-all hover:scale-[1.02]"
                    >
                      <img src={url} alt="" className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-center py-12 text-gray-400 text-xs">
                  검색어를 입력하고 검색해보세요. (AI 추천 키워드를 사용하면 슬롯 라벨에 부합하는 키워드가 추천됩니다)
                </div>
              )}
            </div>
          )}

          {tab === 'generate' && (
            <div className="space-y-4">
              {/* API 키가 없는 경우 안내 문구 노출 */}
              {!hasApiKey && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs leading-relaxed space-y-1">
                  <p className="font-bold flex items-center gap-1">⚠️ AI 이미지 생성을 쓸 수 없습니다</p>
                  <p>서버에 이미지 생성 키(<strong>GEMINI_API_KEY</strong>)가 설정돼 있지 않습니다. 그동안은 상단 탭의 <strong>스톡 검색</strong> 또는 <strong>직접 업로드</strong>를 이용해주세요.</p>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-gray-600">생성할 이미지 프롬프트</label>
                  <button
                    onClick={handleRecommendPrompt}
                    disabled={promptSuggestLoading || !blogText.trim()}
                    className="flex items-center gap-1 px-2.5 py-1 bg-primary-50 hover:bg-primary-100 disabled:opacity-60 text-primary-700 rounded-lg text-[10px] font-bold transition-all"
                  >
                    {promptSuggestLoading ? <Loader2 size={10} className="animate-spin" /> : <Sparkles size={10} />}
                    AI 프롬프트 추천 {slotLabel && `(${slotLabel.slice(0, 8)}...)`}
                  </button>
                </div>
                <textarea
                  value={aiPrompt}
                  onChange={e => setAiPrompt(e.target.value)}
                  placeholder="영어로 상세하게 묘사해주세요 (예: A high-tech professional office desk with a laptop and warm lighting)"
                  rows={3}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-primary-300 outline-none resize-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['1:1', '4:5', '9:16'] as const).map(r => (
                  <button
                    key={r}
                    onClick={() => setAiRatio(r)}
                    disabled={!hasApiKey}
                    className={`py-1.5 text-[11px] font-bold border rounded-lg transition-all ${!hasApiKey ? 'opacity-50 cursor-not-allowed border-gray-200 text-gray-400 bg-white' : aiRatio === r ? 'border-primary-500 bg-primary-50 text-primary-600' : 'border-gray-200 text-gray-500 hover:bg-gray-50'}`}
                  >
                    비율 {r}
                  </button>
                ))}
              </div>

              <button
                onClick={handleAiGenerate}
                disabled={aiGenerating || !aiPrompt.trim() || !hasApiKey}
                className="w-full py-2.5 bg-primary-600 hover:bg-primary-700 disabled:bg-gray-200 disabled:text-gray-400 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors shadow-sm"
              >
                {aiGenerating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                {!hasApiKey ? 'AI 이미지 생성 불가' : aiGenerating ? 'AI 이미지 생성 중... (1~2분)' : '이미지 생성하기'}
              </button>

              {aiError && <p className="text-xs text-red-500 bg-red-50 rounded-lg px-3 py-2">{aiError}</p>}

              {aiGeneratedUrls.length > 0 && (
                <div className="mt-4 border-t border-gray-100 pt-4">
                  <p className="text-xs font-bold text-gray-500 mb-2">생성 결과 (선택하려면 클릭)</p>
                  <div className="grid grid-cols-2 gap-2">
                    {aiGeneratedUrls.map((url, i) => (
                      <button
                        key={i}
                        onClick={() => onSelect(url)}
                        className="aspect-square rounded-xl overflow-hidden border-2 border-transparent hover:border-primary-500 transition-all hover:scale-[1.02] shadow"
                      >
                        <img src={url} alt="" className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'upload' && (
            <div className="flex flex-col items-center justify-center py-12 border-2 border-dashed border-gray-200 rounded-xl bg-gray-50 hover:bg-gray-100/50 transition-colors relative cursor-pointer group">
              <input
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                disabled={uploadLoading}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
              <div className="flex flex-col items-center justify-center text-center space-y-2.5">
                <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-gray-400 group-hover:text-primary-500 transition-colors shadow-sm">
                  {uploadLoading ? <Loader2 size={20} className="animate-spin text-primary-400" /> : <Upload size={20} />}
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-gray-600">이미지 파일을 여기에 업로드</p>
                  <p className="text-[10px] text-gray-400">클릭하거나 이미지 파일을 끌어다 놓으세요</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// 블로그 전용 이미지 크롭 컴포넌트 (3단계: 카드뉴스 회귀 위험 차단 및 완전한 격리)
function CropModal({
  imageSrc,
  onSave,
  onClose,
}: {
  imageSrc: string;
  onSave: (croppedUrl: string) => void;
  onClose: () => void;
}) {
  const [ratio, setRatio] = useState<'1:1' | '4:5' | '9:16' | '16:9'>('1:1');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleCrop = async () => {
    setLoading(true);
    setError('');
    try {
      const img = new Image();
      // CORS 우회 설정
      img.crossOrigin = 'anonymous';
      
      const proxyUrl = imageSrc.startsWith('http')
        ? `/api/proxy-image?url=${encodeURIComponent(imageSrc)}`
        : imageSrc;
      
      img.src = proxyUrl;

      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('이미지를 로드하는 중 오류가 발생했습니다. CORS 정책을 확인하거나 다시 시도해주세요.'));
      });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context 생성 실패');

      let targetRatio = 1;
      if (ratio === '4:5') targetRatio = 4 / 5;
      else if (ratio === '9:16') targetRatio = 9 / 16;
      else if (ratio === '16:9') targetRatio = 16 / 9;

      const imgWidth = img.naturalWidth || img.width;
      const imgHeight = img.naturalHeight || img.height;

      let sWidth = imgWidth;
      let sHeight = imgHeight;
      let sx = 0;
      let sy = 0;

      // 중앙 크롭 영역 산출
      const currentRatio = imgWidth / imgHeight;
      if (currentRatio > targetRatio) {
        sWidth = imgHeight * targetRatio;
        sx = (imgWidth - sWidth) / 2;
      } else {
        sHeight = imgWidth / targetRatio;
        sy = (imgHeight - sHeight) / 2;
      }

      canvas.width = sWidth;
      canvas.height = sHeight;

      ctx.drawImage(img, sx, sy, sWidth, sHeight, 0, 0, sWidth, sHeight);

      const croppedDataUrl = canvas.toDataURL('image/jpeg', 0.9);
      onSave(croppedDataUrl);
    } catch (err: any) {
      console.error(err);
      setError(err.message || '크롭 가공 중 장애가 일어났습니다.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 shrink-0">
          <h3 className="font-bold text-gray-800 text-sm flex items-center gap-1.5">
            <Crop size={16} className="text-primary-500" /> 이미지 크롭
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition-colors">
            <X size={16} />
          </button>
        </div>

        {/* Preview Area */}
        <div className="p-5 flex-1 flex flex-col items-center justify-center gap-4 bg-gray-50 min-h-[300px]">
          <div className="relative border border-gray-200 rounded-xl overflow-hidden bg-white max-h-[250px] w-full flex items-center justify-center">
            <img src={imageSrc} alt="Preview" className="max-h-[250px] object-contain" />
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div 
                className="border-2 border-primary-500 bg-primary-500/10 transition-all duration-300 shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]"
                style={{
                  aspectRatio: ratio === '1:1' ? '1' : ratio === '4:5' ? '4/5' : ratio === '9:16' ? '9/16' : '16/9',
                  width: ratio === '9:16' ? '40%' : ratio === '4:5' ? '60%' : '75%',
                  maxHeight: '100%',
                }}
              />
            </div>
          </div>

          {/* Ratios Options */}
          <div className="w-full space-y-2">
            <p className="text-xs font-bold text-gray-500 text-center">크롭 비율 선택</p>
            <div className="grid grid-cols-4 gap-2">
              {(['1:1', '4:5', '9:16', '16:9'] as const).map(r => (
                <button
                  key={r}
                  onClick={() => setRatio(r)}
                  className={`py-2 text-xs font-bold border rounded-xl transition-all ${ratio === r ? 'border-primary-500 bg-primary-50 text-primary-600' : 'border-gray-200 text-gray-600 hover:bg-gray-100 bg-white'}`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {error && <p className="text-xs text-red-500 bg-red-50 rounded-lg px-3 py-2 w-full text-center">{error}</p>}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-4 border-t border-gray-100 flex items-center justify-end gap-2 bg-gray-50 shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-2 border border-gray-200 hover:bg-gray-100 rounded-xl text-xs font-bold text-gray-600 transition-colors"
          >
            취소
          </button>
          <button
            onClick={handleCrop}
            disabled={loading}
            className="px-5 py-2 bg-primary-600 hover:bg-primary-700 disabled:bg-gray-200 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 shadow-sm"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <Crop size={12} />}
            크롭 완료 및 적용
          </button>
        </div>
      </div>
    </div>
  );
}
