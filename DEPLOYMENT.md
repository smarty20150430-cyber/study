# GitHub → Vercel 배포와 Supabase 저장

## 1. GitHub 저장소에 프로젝트 올리기

미리보기 위쪽의 GitHub 버튼에서 저장소 `study`를 연결합니다. `.env`는 `.gitignore`에 제외되어 있으므로 API 키나 비밀번호가 GitHub에 올라가지 않습니다.

## 2. Vercel을 GitHub 저장소에 연결

1. Vercel에서 `Add New → Project`를 선택합니다.
2. GitHub 계정을 연결하고 `study` 저장소를 가져옵니다.
3. Framework Preset은 `Other`, Build Command와 Output Directory는 비워 두고 배포합니다.
4. Vercel Project Settings → Environment Variables에 아래 변수를 Production, Preview에 설정한 뒤 재배포합니다.

Vercel Hobby의 서버리스 함수 제한을 넘지 않도록 API 경로는 `api/[...path].js` 한 개의 catch-all 함수에서 처리합니다. 각 API 로직은 배포 함수로 세지 않는 `lib/api/`에 모여 있습니다.

| 변수 이름 | 값 |
| --- | --- |
| `SUPABASE_URL` | Supabase Project URL (`https://<project-ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret/service_role 키. 브라우저 공개 금지 |
| `GEMINI_API_KEY` | Google AI Studio의 Gemini API 키 |
| `GEMINI_MODEL` | 선택 사항. 기본값 `gemini-3.5-flash-lite` |
| `TEACHER_PASSWORD` | `2612` (교사 로그인 비밀번호) |
| `TEACHER_SESSION_SECRET` | 길고 무작위인 세션 서명 비밀 문자열 |

Vercel에 GitHub 저장소를 연결하면 이후 기본 브랜치에 변경을 올릴 때 자동으로 다시 배포됩니다. 이 작업 환경에서는 직접 `git push`하지 않으며, 미리보기 상단 GitHub 버튼을 이용합니다.

교사 비밀번호를 변경하면 Vercel Project Settings → Environment Variables의 `TEACHER_PASSWORD`도 같은 값으로 업데이트하고 새 배포를 해야 합니다. 미리보기 환경의 비밀번호 설정과 Vercel 환경 변수는 별도로 관리됩니다.

기존 Upstage 연결에서 Google AI Studio로 전환한 경우 Vercel에 `GEMINI_API_KEY`를 `Production` 환경으로 추가하고 재배포합니다. `UPSTAGE_API_KEY`는 더 이상 코드에서 사용하지 않으며, 원하면 환경 변수 목록에서 삭제해도 됩니다. Gemini 키는 Google AI Studio에서 발급하고 브라우저나 GitHub에 저장하지 않습니다.

## 3. Supabase 데이터베이스와 비공개 Storage 준비

1. Supabase Dashboard → SQL Editor → New query를 엽니다.
2. 저장소의 `supabase-schema.sql` 내용을 붙여 넣고 실행합니다.
3. Storage에 비공개 `lesson-files` 버킷, 방탈출·학습지·개념 정리·원본문제 테이블, 로그인 잠금·요청 제한 테이블이 준비됩니다.

개념 정리를 처음 쓰기 전 `concept_notes` 테이블이 필요합니다. `supabase-schema.sql` 전체를 이미 실행했다면 테이블이 준비된 상태입니다. 그렇지 않다면 최신 파일을 Supabase SQL Editor에서 실행하세요.

새 기능이 추가되어 SQL 파일이 바뀐 경우에는 최신 파일 전체를 다시 실행해 추가 테이블을 만들어 주세요. 이 SQL은 `if not exists`를 사용하므로 이미 있는 데이터를 지우지 않고 빠진 테이블만 준비합니다.

파일은 브라우저에서 Vercel API로 전송되고, API가 교사 세션을 확인한 다음 Supabase의 비공개 Storage에 저장합니다. 교사는 `원본문제 방탈출`, `학습지`, `원본 개념 정리` 중 결과 종류를 고릅니다. 개념 정리는 원문의 문장·공식·예시 순서를 보존하고, 이미지/PDF 원본 페이지를 signed preview로 함께 보여줍니다. 교사가 검토·공개한 뒤 학생은 `개념 정리` 메뉴에서 읽을 수 있습니다. 서버가 자료를 읽고 Gemini로 보내며 학생 브라우저에는 API 키를 노출하지 않습니다.

방탈출 생성은 업로드 자료에서 먼저 실제 원본문제를 찾고, 각 미션에 해당 원문 문제와 풀이 단계 연결 정보를 저장합니다. 모델이 방 계획을 반환하지 못하면 추출한 원본문제로 직접 풀어 보는 방을 구성하며, 원문 문제가 전혀 없으면 일반 퀴즈를 대신 만들지 않고 중단합니다.

## 파일 제한과 보안

- TXT, Markdown, CSV, JSON, PDF, DOCX, PNG, JPG, WEBP: 파일당 10MB 이하
- PDF와 그림 파일은 Gemini 시각 입력으로 도형·그래프·문제 이미지를 분석하고, 교사 검토 화면에는 원본 그림/해당 PDF 페이지를 미리보기로 붙입니다. 수식은 LaTeX 코드가 아니라 일반 수학 표기로 정리합니다.
- 브라우저가 Supabase의 짧은 만료 업로드 URL로 파일을 직접 올리므로 Vercel 함수 본문 제한을 넘지 않습니다.
- Supabase Storage 제한도 10MB로 설정하도록 `supabase-schema.sql`을 업데이트했습니다. SQL Editor에서 최신 파일을 다시 실행해야 새 크기 제한이 적용됩니다.
- Storage 버킷은 비공개이며 Supabase 서버 키는 Vercel 함수에서만 사용합니다.
- GitHub에 `.env`, API 키, `service_role` 키를 올리지 마세요.
- Vercel 함수의 업로드 본문 제한 때문에 대용량 영상·스캔 PDF는 업로드하지 않습니다.
