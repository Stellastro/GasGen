# 가스 효과 생성기 · 웹판

V4를 갤럭시 탭에서 쓸 수 있도록 옮긴 정적 웹 앱입니다. WebGL 2가 켜진 브라우저에서는 연기 입자를 한 번의 묶음 그리기로 처리합니다. 그래픽 가속을 사용할 수 없으면 Canvas 2D로 실행되며 미리보기 하단에 현재 방식을 표시합니다.

## GitHub Pages에서 실행

1. GitHub에서 새 저장소를 만듭니다. 예를 들어 저장소 이름을 `gas-fx-web`로 지정합니다. GitHub Free에서 Pages를 쓰려면 공개 저장소를 선택합니다.
2. 휴대폰의 **내 파일**에서 ZIP을 풉니다. 삼성 인터넷에서 GitHub 저장소의 **Code → Add file → Upload files → choose your files**를 누르고, 압축을 푼 파일들을 모두 선택합니다. **Commit changes**를 누릅니다. 모든 파일이 저장소 첫 화면에 바로 보여야 합니다.
3. **Settings → Pages → Build and deployment**에서 **Deploy from a branch**를 고릅니다. 브랜치는 **main**, 폴더는 **/(root)**를 선택하고 **Save**를 누릅니다.
4. 배포가 끝나면 같은 페이지에 나타나는 **Visit site**와 HTTPS 주소를 삼성 인터넷에서 엽니다. Pydroid나 빌드 도구를 설치할 필요가 없습니다.

Git을 사용한다면 빈 저장소를 만든 뒤, 압축을 푼 폴더에서 다음 명령을 실행하세요.

```sh
git init -b main
git add .
git commit -m "Add smoke effect web app"
git remote add origin https://github.com/USERNAME/gas-fx-web.git
git push -u origin main
```

[GitHub Pages 만들기](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site) · [배포 브랜치 설정](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

공개 Pages에 올라가는 것은 이 앱의 코드와 기본 연기 이미지입니다. 개인 사진과 효과음은 저장소에 넣지 않고 사이트에서 `열기`로 선택하면 갤럭시 탭 안에서만 처리합니다. GitHub Pages의 실제 접근 제한은 GitHub Enterprise Cloud 조직의 지원 대상 프로젝트 사이트에서 설정할 수 있습니다. [비공개 GitHub Pages 안내](https://docs.github.com/en/enterprise-cloud@latest/pages/getting-started-with-github-pages/changing-the-visibility-of-your-github-pages-site)

## 방출점

- **추가**를 누른 뒤 미리보기를 터치하면 해당 위치에 새 방출점이 놓입니다. 같은 탭에서 방출점을 선택하고 이동·삭제·색상 변경을 할 수 있습니다.
- **터치 팔로우**는 방출점 위치를 고정한 채 미리보기에서 손가락이 가리키는 방향을 따릅니다. 위치를 바꿀 때는 **위치 옮기기**를 누릅니다.
- **드래그**는 미리보기에서 끌기 시작한 위치를 방출점 위치로 삼고, 끝점 쪽으로 각도를 고정합니다. 드래그 길이는 V4처럼 공통 속도 설정에 반영됩니다. 각도는 0°가 위쪽, 90°가 오른쪽입니다.
- **방사**는 방출점 중심에서 사방으로 퍼집니다.
- **방출**을 한 번 누르면 등록된 모든 점이 동시에 나오며, 기본·고급 슬라이더는 점들이 공유합니다. 색상은 점별로 적용합니다. 화면 틴트에는 현재 선택한 방출점 색이 쓰입니다. 입자 수 상한은 V4와 같은 총 500개입니다.

## 사진과 효과음

- 입자·배경·피사체 이미지는 선택 후 미리보기에서 **적용**을 누릅니다. 배경과 피사체는 접거나 회전해도 원본 비율로 전체가 보이며, 비율이 다르면 여백이 생깁니다.
- **효과음 → 효과음 폴더 열기**에서 폴더를 선택하면 하위 폴더의 WAV·MP3도 한꺼번에 등록합니다. 브라우저가 폴더 선택을 제공하지 않으면 **ZIP 열기** 또는 **파일 선택**을 사용할 수 있습니다. ZIP은 일반 ZIP의 저장·Deflate 방식이며 ZIP64나 암호 ZIP은 지원하지 않습니다.
- 브라우저의 폴더 선택이 막히면 Android에서 일반 하위 폴더(예시 `Music/GasEffects`)를 선택하세요. Android는 내부 저장소나 `Download`의 최상위 폴더에 대한 접근을 제한할 수 있습니다.
- 가져올 때 재생 길이와 음향 반응을 준비합니다. 방출할 때 필터에 맞는 효과음 하나를 재생하며, 그 길이와 음량·음높이·변화율을 방출에 반영합니다. 음향 분석이 지원되지 않는 파일은 브라우저가 재생할 수 있을 때 길이만 반영합니다.
- 앱이 사진이나 효과음을 업로드하지 않습니다. 새로고침 후에는 다시 선택하면 됩니다.

PC에서 먼저 확인하려면 압축을 푼 폴더에서 `python -m http.server 8000`을 실행한 후 같은 PC의 브라우저에서 `http://localhost:8000`을 여세요. 갤럭시 탭에서 폴더 선택을 쓰려면 GitHub Pages의 HTTPS 주소로 접속하세요.
