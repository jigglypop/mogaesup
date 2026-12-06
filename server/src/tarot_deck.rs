//! The seventy-eight cards of the 타로 deck: what each is called, what it says upright and reversed (for the page and for
//! the model that reads a draw), and the scene its picture is drawn after, with the deck's character in the place of the
//! card's figure.

/// One card. `id` is `major-00` … `major-21`, or a suit and its rank `01` (ace) … `14` (king).
pub struct Card {
    pub id: &'static str,
    pub name: &'static str,
    /// Its name in English, for the picture's prompt.
    pub english: &'static str,
    pub upright: &'static str,
    pub reversed: &'static str,
    /// What the picture shows, for the image model: "the character" is the one of the reference picture.
    pub scene: &'static str,
}

impl Card {
    /// `major`, or the suit: `wands`, `cups`, `swords`, `pentacles`.
    pub fn suit(&self) -> &'static str {
        self.id.split_once('-').map_or("major", |(suit, _)| suit)
    }

    /// 0–21 among the major arcana, 1 (ace) – 14 (king) in a suit.
    pub fn number(&self) -> u32 {
        self.id.split_once('-').and_then(|(_, number)| number.parse().ok()).unwrap_or(0)
    }
}

const fn card(
    id: &'static str,
    name: &'static str,
    english: &'static str,
    upright: &'static str,
    reversed: &'static str,
    scene: &'static str,
) -> Card {
    Card { id, name, english, upright, reversed, scene }
}

/// The deck in its usual order: the major arcana, then wands, cups, swords and pentacles from ace to king.
pub const DECK: [Card; 78] = [
    card(
        "major-00",
        "바보",
        "The Fool",
        "새 출발, 자유로움, 믿고 내딛는 한 걸음",
        "무모함, 준비 없는 시작, 망설임",
        "the character steps lightly toward the edge of a cliff under a bright sun, a small bundle on a stick over its shoulder, a white flower beside it, mountains far behind",
    ),
    card(
        "major-01",
        "마법사",
        "The Magician",
        "의지, 가진 것을 쓰는 힘, 시작할 준비",
        "재주의 낭비, 속임, 흩어진 집중",
        "the character stands at a table laid with a cup, a wand, a sword and a coin, one paw raised to the sky and one pointing to the ground, roses and lilies around",
    ),
    card(
        "major-02",
        "여사제",
        "The High Priestess",
        "직관, 고요한 앎, 드러나지 않은 것",
        "외면한 속마음, 비밀, 겉도는 판단",
        "the character sits still between a dark pillar and a pale pillar before a veil of pomegranates, a crescent moon at its feet, a scroll under its paw",
    ),
    card(
        "major-03",
        "여황제",
        "The Empress",
        "풍요, 돌봄, 자라나는 것",
        "지나친 간섭, 메마름, 자신을 돌보지 못함",
        "the character rests on soft cushions in a field of ripe wheat by a stream, a crown of twelve stars on its head, a forest behind",
    ),
    card(
        "major-04",
        "황제",
        "The Emperor",
        "질서, 책임, 든든한 기반",
        "고집, 지나친 통제, 흔들리는 권위",
        "the character sits upright on a stone throne carved with rams' heads, a small orb under one paw, bare red mountains behind",
    ),
    card(
        "major-05",
        "교황",
        "The Hierophant",
        "가르침, 전통, 믿을 만한 조언",
        "틀에 갇힘, 형식뿐인 관계, 내 방식 찾기",
        "the character sits between two grey pillars wearing a tall triple crown, one paw raised in blessing, two crossed keys at its feet and two little ones of its kind listening",
    ),
    card(
        "major-06",
        "연인",
        "The Lovers",
        "사랑, 마음이 맞음, 중요한 선택",
        "어긋남, 흔들리는 선택, 불균형한 관계",
        "the character and a second one of its kind stand side by side in a garden, one by a fruit tree and one by a tree of flames, a great winged figure of cloud and sun above them",
    ),
    card(
        "major-07",
        "전차",
        "The Chariot",
        "의지로 나아감, 승리, 방향을 잡음",
        "방향을 잃음, 밀어붙이기만 함, 통제 불능",
        "the character rides in a stone chariot under a canopy of stars, drawn by one black sphinx and one white sphinx, a walled town behind",
    ),
    card(
        "major-08",
        "힘",
        "Strength",
        "부드러운 용기, 인내, 스스로를 다스림",
        "자신 없음, 조급함, 억눌린 감정",
        "the character gently rests its paws on the muzzle of a calm lion in a green meadow, a garland of flowers around them both",
    ),
    card(
        "major-09",
        "은둔자",
        "The Hermit",
        "혼자 돌아보는 시간, 지혜, 길을 비춤",
        "고립, 외로움, 피하기만 함",
        "the character stands alone on a snowy mountain top in a grey hooded cloak, holding up a lantern with a star inside, a staff beside it",
    ),
    card(
        "major-10",
        "운명의 수레바퀴",
        "Wheel of Fortune",
        "흐름의 변화, 기회, 돌아오는 때",
        "뜻밖의 꼬임, 때를 놓침, 흐름을 거스름",
        "a great golden wheel marked with symbols turns in a blue sky among clouds, the character sitting calmly on top of it, a snake sliding down one side",
    ),
    card(
        "major-11",
        "정의",
        "Justice",
        "공정함, 책임, 바른 판단",
        "불공정, 책임 회피, 치우친 판단",
        "the character sits between two pillars before a purple curtain, a pair of scales hanging from one paw and an upright sword resting against the other",
    ),
    card(
        "major-12",
        "매달린 사람",
        "The Hanged Man",
        "멈춤, 다르게 보기, 내려놓음",
        "버티기만 함, 헛된 희생, 미루기",
        "the character hangs upside down by one hind leg from a living wooden beam, perfectly calm, a soft glow around its head",
    ),
    card(
        "major-13",
        "죽음",
        "Death",
        "끝과 새 시작, 정리, 변화",
        "끝내지 못함, 변화를 붙잡음, 묵은 것",
        "the character rides a white horse carrying a black banner with a white rose, a sun rising between two towers on the far side of a river",
    ),
    card(
        "major-14",
        "절제",
        "Temperance",
        "균형, 조화, 알맞게 섞음",
        "지나침, 조급함, 어긋난 균형",
        "the character stands with one paw in a pool and one on the bank, pouring water between two cups, soft wings at its back, irises growing beside a path to distant hills",
    ),
    card(
        "major-15",
        "악마",
        "The Devil",
        "집착, 유혹, 스스로 맨 사슬",
        "벗어남, 끊어 냄, 사슬을 알아차림",
        "the character sits before a dark stone block wearing a loose chain collar it could slip out of, small bat wings of shadow behind it, a torch burning low",
    ),
    card(
        "major-16",
        "탑",
        "The Tower",
        "갑작스러운 변화, 무너짐, 드러나는 진실",
        "피한 위기, 미뤄진 변화, 무너짐 뒤의 수습",
        "lightning strikes the crown off a tall stone tower on a crag at night, sparks falling, the character leaping clear with its ears flying",
    ),
    card(
        "major-17",
        "별",
        "The Star",
        "희망, 회복, 잔잔한 믿음",
        "실망, 믿음을 잃음, 지친 마음",
        "the character kneels by a pool under one great star and seven small ones, pouring water from two jugs onto the land and into the pool, a bird in a tree behind",
    ),
    card(
        "major-18",
        "달",
        "The Moon",
        "불안, 흐릿함, 직감과 꿈",
        "걷히는 안개, 드러나는 오해, 가라앉는 불안",
        "the character and a wolf call at a full moon with a face, on either side of a path that runs between two towers, a crayfish climbing out of a pool in front",
    ),
    card(
        "major-19",
        "태양",
        "The Sun",
        "기쁨, 활력, 환하게 풀림",
        "잠시 흐림, 들뜬 기대, 늦어지는 기쁨",
        "the character rides a small white horse under a huge smiling sun, a red banner streaming, tall sunflowers looking over a garden wall",
    ),
    card(
        "major-20",
        "심판",
        "Judgement",
        "깨어남, 결산, 다시 부름",
        "자책, 미루는 결정, 지난 일에 묶임",
        "the character rises from an open wooden box with its paws raised toward a trumpet sounding from the clouds, a white flag with a cross hanging from the trumpet, mountains of ice behind",
    ),
    card(
        "major-21",
        "세계",
        "The World",
        "완성, 한 바퀴의 끝, 어우러짐",
        "마무리 부족, 늦어지는 끝, 미완의 느낌",
        "the character dances inside a great oval wreath of leaves tied with red ribbons, a light scarf around it, small clouds in the four corners holding a bull, a lion, an eagle and a face",
    ),
    card(
        "wands-01",
        "완드 에이스",
        "Ace of Wands",
        "새 의욕, 시작되는 일, 번뜩임",
        "식은 의욕, 늦어지는 시작, 헛힘",
        "a paw comes out of a cloud holding a sprouting wooden staff over a green valley with a castle on a hill, the character looking up at it",
    ),
    card(
        "wands-02",
        "완드 2",
        "Two of Wands",
        "계획, 넓은 시야, 다음 걸음",
        "망설임, 좁은 계획, 떠나지 못함",
        "the character stands on a castle wall holding a small globe, one staff in its paw and one fixed to the wall, looking out over sea and hills",
    ),
    card(
        "wands-03",
        "완드 3",
        "Three of Wands",
        "뻗어 나감, 기다리던 소식, 내다봄",
        "늦어지는 결과, 좁은 시야, 기대와 다름",
        "the character stands on a cliff with its back turned among three planted staffs, watching ships cross a golden sea",
    ),
    card(
        "wands-04",
        "완드 4",
        "Four of Wands",
        "축하, 안정, 반가운 모임",
        "미뤄진 축하, 불안한 터전, 어색한 모임",
        "four staffs hold up a garland of flowers and fruit, the character dancing beneath it with flowers in its paws, a castle and a small crowd behind",
    ),
    card(
        "wands-05",
        "완드 5",
        "Five of Wands",
        "경쟁, 부딪힘, 시끄러운 의견",
        "다툼을 피함, 풀리는 갈등, 속으로 삭임",
        "the character and four others of its kind in different colours play-fight with long staffs crossed every which way on bare ground",
    ),
    card(
        "wands-06",
        "완드 6",
        "Six of Wands",
        "인정, 성과, 앞장섬",
        "늦은 인정, 자만, 뒤처진 느낌",
        "the character rides a white horse wearing a laurel wreath and carrying a staff with another wreath, five more staffs raised around it by a cheering crowd",
    ),
    card(
        "wands-07",
        "완드 7",
        "Seven of Wands",
        "지켜 냄, 버팀, 물러서지 않음",
        "지침, 밀림, 과한 방어",
        "the character stands on a rise holding a staff across its body, six staffs pushing up from below the edge",
    ),
    card(
        "wands-08",
        "완드 8",
        "Eight of Wands",
        "빠른 진행, 소식, 한꺼번에 움직임",
        "지연, 엇갈림, 서두르다 꼬임",
        "eight staffs fly in a row through the open sky over a river and green country, the character running along below after them",
    ),
    card(
        "wands-09",
        "완드 9",
        "Nine of Wands",
        "끈기, 마지막 고비, 경계",
        "지쳐 버림, 지나친 의심, 내려놓을 때",
        "the character leans on a staff with a bandage round its head, looking warily to one side, eight staffs standing like a fence behind it",
    ),
    card(
        "wands-10",
        "완드 10",
        "Ten of Wands",
        "무거운 짐, 책임, 끝까지 짊어짐",
        "짐을 내려놓음, 나눠 지기, 버거움을 인정함",
        "the character trudges toward a distant village with a heavy bundle of ten staffs held in its front paws, its head bowed behind them",
    ),
    card(
        "wands-11",
        "완드 시종",
        "Page of Wands",
        "호기심, 새 소식, 해 보고 싶은 마음",
        "산만함, 시작만 함, 반갑지 않은 소식",
        "the character stands in a desert in a feathered hat and a tunic patterned with salamanders, looking up at the sprouting top of a tall staff",
    ),
    card(
        "wands-12",
        "완드 기사",
        "Knight of Wands",
        "추진력, 모험, 뜨거운 행동",
        "성급함, 금세 식음, 좌충우돌",
        "the character in armour with a plume of flame rides a rearing chestnut horse across a desert with three pyramids, a staff in its paw",
    ),
    card(
        "wands-13",
        "완드 여왕",
        "Queen of Wands",
        "자신감, 따뜻한 매력, 당당함",
        "예민함, 질투, 꺾인 자신감",
        "the character sits on a throne carved with lions and sunflowers, a staff in one paw and a sunflower in the other, a black cat at its feet",
    ),
    card(
        "wands-14",
        "완드 왕",
        "King of Wands",
        "이끄는 힘, 큰 그림, 결단",
        "독단, 급한 성미, 말뿐인 계획",
        "the character sits on a throne with a tall back painted with lions and salamanders, a sprouting staff in its paw, a small lizard by its foot",
    ),
    card(
        "cups-01",
        "컵 에이스",
        "Ace of Cups",
        "새 감정, 차오르는 마음, 사랑의 시작",
        "막힌 감정, 허전함, 마음을 닫음",
        "a paw comes out of a cloud holding a golden cup that overflows in five streams into a pond of water lilies, a white dove above, the character watching from the bank",
    ),
    card(
        "cups-02",
        "컵 2",
        "Two of Cups",
        "마음이 통함, 좋은 만남, 화해",
        "어긋난 마음, 서먹함, 균형이 깨진 관계",
        "the character and a second one of its kind face each other, each holding out a cup, a winged lion's head above a staff with two snakes between them",
    ),
    card(
        "cups-03",
        "컵 3",
        "Three of Cups",
        "함께 기뻐함, 우정, 축하",
        "지나친 어울림, 소외감, 겉도는 모임",
        "the character and two others of its kind dance in a ring raising three cups together, pumpkins and fruit at their feet",
    ),
    card(
        "cups-04",
        "컵 4",
        "Four of Cups",
        "시큰둥함, 돌아봄, 놓치는 제안",
        "다시 생기는 관심, 새 기회를 봄, 털고 일어남",
        "the character sits under a tree with its paws folded, looking at three cups on the grass, while a paw from a cloud offers a fourth it does not see",
    ),
    card(
        "cups-05",
        "컵 5",
        "Five of Cups",
        "상실, 아쉬움, 남은 것을 못 봄",
        "받아들임, 다시 일어섬, 남은 것을 돌아봄",
        "the character stands in a dark cloak with its head down over three spilled cups, two cups still standing behind it, a bridge and a house across a river",
    ),
    card(
        "cups-06",
        "컵 6",
        "Six of Cups",
        "추억, 순수한 호의, 반가운 재회",
        "과거에 머묾, 놓아야 할 추억, 철없음",
        "the character offers a cup filled with white flowers to a little one of its kind in an old village square, five more flower-filled cups around them",
    ),
    card(
        "cups-07",
        "컵 7",
        "Seven of Cups",
        "많은 선택, 상상, 들뜬 기대",
        "현실을 봄, 선택을 좁힘, 깨지는 환상",
        "the character stands with its back turned before seven cups floating on a cloud, each holding something different: a castle, jewels, a wreath, a dragon, a snake, a veiled shape, a face",
    ),
    card(
        "cups-08",
        "컵 8",
        "Eight of Cups",
        "떠남, 더 깊은 것을 찾음, 미련을 둠",
        "떠나지 못함, 돌아옴, 방황",
        "the character walks away up a rocky path by a river under a moon with a face, leaning on a staff, eight stacked cups left behind in front",
    ),
    card(
        "cups-09",
        "컵 9",
        "Nine of Cups",
        "만족, 바라던 것을 얻음, 넉넉함",
        "채워지지 않는 마음, 과한 욕심, 겉만 좋음",
        "the character sits contentedly on a wooden bench with its paws folded, nine golden cups in a curved row on a draped shelf behind it",
    ),
    card(
        "cups-10",
        "컵 10",
        "Ten of Cups",
        "화목, 마음의 충만, 함께하는 행복",
        "어긋난 가족, 깨진 기대, 겉도는 평화",
        "the character and a second one of its kind stand together with paws raised to a rainbow of ten cups, two little ones dancing beside them, a small house by a river",
    ),
    card(
        "cups-11",
        "컵 시종",
        "Page of Cups",
        "설레는 소식, 감수성, 순수한 제안",
        "미숙한 감정, 변덕, 실망스러운 소식",
        "the character in a flowered tunic and a soft hat stands by the sea holding a cup from which a small fish looks out at it",
    ),
    card(
        "cups-12",
        "컵 기사",
        "Knight of Cups",
        "다가오는 제안, 낭만, 마음을 따름",
        "뜬구름, 변하는 마음, 지키지 못할 약속",
        "the character in armour with small wings on its helmet rides a calm white horse at a walk, holding a cup out before it, a river winding behind",
    ),
    card(
        "cups-13",
        "컵 여왕",
        "Queen of Cups",
        "공감, 깊은 이해, 다정한 돌봄",
        "감정에 휩쓸림, 기댐, 마음을 숨김",
        "the character sits on a throne at the edge of the sea decorated with small sea-children, gazing at an ornate closed cup held in both paws",
    ),
    card(
        "cups-14",
        "컵 왕",
        "King of Cups",
        "차분한 마음, 너그러움, 감정을 다스림",
        "속을 감춤, 기분에 흔들림, 차가움",
        "the character sits on a stone throne that floats on a rough sea, a cup in one paw and a short sceptre in the other, a ship and a leaping fish behind",
    ),
    card(
        "swords-01",
        "소드 에이스",
        "Ace of Swords",
        "명료함, 결단, 새로운 생각",
        "혼란, 날 선 말, 잘못 든 결정",
        "a paw comes out of a cloud holding an upright sword whose point passes through a golden crown hung with an olive branch and a palm, sharp mountains below, the character looking up",
    ),
    card(
        "swords-02",
        "소드 2",
        "Two of Swords",
        "결정을 미룸, 팽팽한 균형, 눈을 가림",
        "드러나는 사실, 결정의 순간, 흔들리는 균형",
        "the character sits on a stone bench by the sea at night wearing a blindfold, two swords crossed over its chest, a crescent moon above",
    ),
    card(
        "swords-03",
        "소드 3",
        "Three of Swords",
        "마음의 상처, 아픈 진실, 이별",
        "아물어 감, 털어놓음, 놓아 보냄",
        "three swords pierce a large red heart in a grey sky of rain clouds, the character sitting small beneath it with its ears down",
    ),
    card(
        "swords-04",
        "소드 4",
        "Four of Swords",
        "휴식, 회복, 잠시 물러남",
        "쉬지 못함, 다시 움직임, 지쳐 멈춤",
        "the character lies asleep on a stone bed in a quiet chapel with its paws together, three swords on the wall above it and one along the side of the bed, a stained glass window behind",
    ),
    card(
        "swords-05",
        "소드 5",
        "Five of Swords",
        "이기고도 씁쓸함, 다툼, 자존심 싸움",
        "화해의 시도, 물러섬, 남은 앙금",
        "the character holds three swords and looks back with a smirk at two others of its kind walking away by a choppy sea, two swords left on the ground under a ragged sky",
    ),
    card(
        "swords-06",
        "소드 6",
        "Six of Swords",
        "옮겨 감, 나아지는 쪽으로, 조용한 회복",
        "떠나지 못함, 풀리지 않은 짐, 되돌아감",
        "the character sits wrapped in a cloak in a flat boat with six swords standing in its bow, another of its kind poling it from rough water toward calm water and a far shore",
    ),
    card(
        "swords-07",
        "소드 7",
        "Seven of Swords",
        "꾀, 혼자 챙김, 몰래 하는 일",
        "들통남, 털어놓음, 꾀가 통하지 않음",
        "the character tiptoes away from a camp of bright tents carrying five swords in its paws and looking back over its shoulder, two swords left standing behind",
    ),
    card(
        "swords-08",
        "소드 8",
        "Eight of Swords",
        "갇힌 느낌, 스스로 묶음, 옴짝달싹 못함",
        "풀려남, 다르게 보기, 한 걸음 내딛음",
        "the character stands loosely bound and blindfolded on wet ground among eight swords stuck in the earth, a castle on a rock far behind",
    ),
    card(
        "swords-09",
        "소드 9",
        "Nine of Swords",
        "걱정, 잠 못 드는 밤, 자책",
        "걱정을 덜어 냄, 도움을 청함, 지나가는 악몽",
        "the character sits up in bed at night with its paws over its face, a quilt of roses and stars over its legs, nine swords hanging on the dark wall behind",
    ),
    card(
        "swords-10",
        "소드 10",
        "Ten of Swords",
        "바닥, 끝난 일, 더 나빠질 것 없음",
        "다시 일어남, 지나간 고비, 끝을 받아들임",
        "the character lies flat and theatrical on the ground by still water with ten toy swords standing in a row along its cloak, a black sky above and a band of yellow dawn at the horizon",
    ),
    card(
        "swords-11",
        "소드 시종",
        "Page of Swords",
        "호기심, 살핌, 날카로운 질문",
        "뒷말, 말뿐임, 성급한 판단",
        "the character stands on windy rough ground holding a sword upright in both paws and looking over its shoulder, clouds racing and birds high above",
    ),
    card(
        "swords-12",
        "소드 기사",
        "Knight of Swords",
        "돌진, 빠른 판단, 거침없는 말",
        "무모함, 말로 벤 상처, 앞만 봄",
        "the character in armour charges on a galloping white horse with its sword raised, its cloak and the trees bent by the wind, torn clouds behind",
    ),
    card(
        "swords-13",
        "소드 여왕",
        "Queen of Swords",
        "분명함, 독립적인 판단, 솔직함",
        "차가움, 날카로운 비판, 닫힌 마음",
        "the character sits in profile on a high stone throne carved with butterflies, a sword held upright in one paw and the other paw raised, clouds low on the horizon",
    ),
    card(
        "swords-14",
        "소드 왕",
        "King of Swords",
        "이성, 공정한 권위, 원칙",
        "냉정함, 말로 누름, 융통성 없음",
        "the character sits facing forward on a tall throne carved with butterflies and crescent moons, a sword held slightly tilted in its paw, tall thin trees and clouds behind",
    ),
    card(
        "pentacles-01",
        "펜타클 에이스",
        "Ace of Pentacles",
        "새 기회, 실속 있는 시작, 안정의 씨앗",
        "놓친 기회, 부실한 계획, 새는 돈",
        "a paw comes out of a cloud holding a large golden coin marked with a star over a garden of lilies, a hedge arch opening onto mountains, the character sitting below",
    ),
    card(
        "pentacles-02",
        "펜타클 2",
        "Two of Pentacles",
        "균형 잡기, 융통성, 여러 일을 돌림",
        "버거움, 뒤죽박죽, 우선순위 필요",
        "the character in a tall hat dances while juggling two golden coins joined by a loop like a figure eight, two ships riding high waves behind",
    ),
    card(
        "pentacles-03",
        "펜타클 3",
        "Three of Pentacles",
        "협력, 솜씨, 함께 쌓는 일",
        "손발이 안 맞음, 인정받지 못함, 대충 함",
        "the character stands on a bench carving the stone arch of a cathedral with three coins in its tracery, two others of its kind in robes holding up a plan beside it",
    ),
    card(
        "pentacles-04",
        "펜타클 4",
        "Four of Pentacles",
        "지킴, 아낌, 안정에 대한 욕심",
        "움켜쥠을 풂, 지나친 씀, 불안한 지킴",
        "the character sits on a stone seat hugging a golden coin to its chest, one coin balanced on its crown and one under each hind paw, a town behind",
    ),
    card(
        "pentacles-05",
        "펜타클 5",
        "Five of Pentacles",
        "어려운 때, 도움이 필요한 시기, 외로움",
        "회복, 도움을 받음, 고비를 넘김",
        "the character and a second one of its kind with a small crutch walk through falling snow past a lit stained glass window that shows five golden coins",
    ),
    card(
        "pentacles-06",
        "펜타클 6",
        "Six of Pentacles",
        "나눔, 주고받음, 공정한 도움",
        "기울어진 주고받음, 조건 붙은 도움, 빚",
        "the character in a merchant's robe holds a pair of scales in one paw and drops coins with the other into the paws of two kneeling others of its kind, six coins in the air above",
    ),
    card(
        "pentacles-07",
        "펜타클 7",
        "Seven of Pentacles",
        "기다림, 가꾼 것을 돌아봄, 긴 호흡",
        "조바심, 헛수고 같은 느낌, 방향을 다시 봄",
        "the character leans on a hoe and looks thoughtfully at a leafy vine on which seven golden coins hang like fruit",
    ),
    card(
        "pentacles-08",
        "펜타클 8",
        "Eight of Pentacles",
        "꾸준한 연습, 성실, 솜씨를 닦음",
        "지루함, 건성으로 함, 완벽에 매임",
        "the character sits at a workbench with a small hammer and chisel carving a star into a golden coin, six finished coins hung on a post and one on the ground, a town far behind",
    ),
    card(
        "pentacles-09",
        "펜타클 9",
        "Nine of Pentacles",
        "여유, 스스로 이룬 풍요, 혼자서도 넉넉함",
        "겉만 넉넉함, 지나친 의존, 허전한 여유",
        "the character stands in a vineyard heavy with grapes wearing a flowered robe, a small hooded falcon perched on its raised paw, nine golden coins among the vines",
    ),
    card(
        "pentacles-10",
        "펜타클 10",
        "Ten of Pentacles",
        "오래가는 안정, 가족, 이어지는 풍요",
        "집안 문제, 불안한 기반, 돈에 얽힌 갈등",
        "the character, old and grey, in a richly patterned robe sits before a town archway patting two small white animals, a young couple of its kind and a little one beside it, ten golden coins set over the scene",
    ),
    card(
        "pentacles-11",
        "펜타클 시종",
        "Page of Pentacles",
        "배움, 성실한 시작, 현실적인 계획",
        "미루기, 집중 못함, 배움을 게을리함",
        "the character stands in a flowering meadow holding a golden coin up lightly in both paws and gazing at it, a ploughed field and a grove behind",
    ),
    card(
        "pentacles-12",
        "펜타클 기사",
        "Knight of Pentacles",
        "꾸준함, 책임감, 느려도 확실함",
        "정체, 지나친 신중, 게으름",
        "the character in dark armour sits on a heavy black horse standing still, holding a golden coin before it and looking over a ploughed field",
    ),
    card(
        "pentacles-13",
        "펜타클 여왕",
        "Queen of Pentacles",
        "살뜰함, 넉넉한 돌봄, 실속",
        "자신을 돌보지 못함, 일과 삶의 불균형, 지나친 걱정",
        "the character sits on a throne carved with fruit and goats under an arch of roses, cradling a golden coin in its lap, a rabbit hopping in the corner",
    ),
    card(
        "pentacles-14",
        "펜타클 왕",
        "King of Pentacles",
        "풍요, 든든함, 일군 것을 지킴",
        "욕심, 돈에 매임, 고집스러운 방식",
        "the character sits on a throne carved with bulls' heads in a robe covered with grapes and vines, a golden coin on its knee and a sceptre in its paw, a castle behind",
    ),
];

/// The card every other card's picture is matched to: the first one drawn, from the style's words alone. Each later
/// card is drawn with this one's picture beside the character's portrait, so the whole deck is one hand's work.
pub const ANCHOR: &str = "major-00";

/// The one look of the deck, said the same way for every card: the format, the frame, the paper, the line, the
/// colours, where the figure stands and how the character is drawn.
pub const STYLE: &str = concat!(
    "Format: one upright card, two wide by three tall, filling the whole picture edge to edge; nothing outside the card. ",
    "Frame: cream paper (#f6efe0) with a double ruled border in deep indigo (#3a2a8c), the outer rule thicker than the inner, ",
    "set in from the edge by about four percent of the width, with one small gold (#e2b24a) four-pointed star in each corner; ",
    "the scene sits inside the border and never crosses it. ",
    "Drawing: a flat two-dimensional storybook illustration, never a 3D render or a photograph; even inked outlines in deep ",
    "indigo, never black; flat watercolour washes with a light paper grain; no gradients but in the sky; soft light from the upper left; ",
    "simple shapes, few details. ",
    "Colours: only cream #f6efe0, deep indigo #3a2a8c, lavender #b9a8f0, warm gold #e2b24a, dusty rose #e79aa8, sage green ",
    "#8fbf9a and sky blue #a9cfe8, with their lighter tints. ",
    "Composition: the figure stands in the middle and takes about three fifths of the card's height; the horizon lies a third ",
    "of the way up; sky above, ground below; every object of the scene is whole and inside the frame. ",
    "The character: the one of the reference picture, drawn the same way on every card: its kind, its face, its colours, its ",
    "markings and whatever it wears kept as they are, standing upright when it acts as the card's figure. Every other ",
    "figure is one of its kind or a small animal drawn the same way: no humans. ",
    "Mood: friendly and calm, nothing frightening or gory. ",
    "No lettering, numerals, title, caption or signature anywhere."
);

/// How a suit's own things are drawn on every card of it, and the tint its sky takes.
pub fn suit_style(suit: &str) -> &'static str {
    match suit {
        "wands" => {
            "Each wand is the same straight wooden staff with three small green leaves sprouting near its top. The sky is tinted dusty rose."
        }
        "cups" => {
            "Each cup is the same plain golden goblet with a round bowl and a short stem. The sky is tinted sky blue."
        }
        "swords" => {
            "Each sword is the same straight silver sword with a small gold cross-guard, blunt and toy-like. The sky is tinted pale lavender."
        }
        "pentacles" => {
            "Each pentacle is the same flat gold coin with a five-pointed star cut into it. The sky is tinted sage green."
        }
        _ => "The sky is tinted lavender, lighter toward the horizon.",
    }
}

/// The card called `id`.
pub fn find(id: &str) -> Option<&'static Card> {
    DECK.iter().find(|card| card.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn the_deck_is_twenty_two_and_four_suits_of_fourteen_each_named_once() {
        let ids: HashSet<_> = DECK.iter().map(|card| card.id).collect();
        let names: HashSet<_> = DECK.iter().map(|card| card.name).collect();
        assert_eq!((ids.len(), names.len()), (78, 78));
        assert_eq!(
            DECK.iter().filter(|card| card.suit() == "major").map(Card::number).collect::<Vec<_>>(),
            (0..22).collect::<Vec<_>>()
        );
        for suit in ["wands", "cups", "swords", "pentacles"] {
            let ranks: Vec<_> = DECK.iter().filter(|card| card.suit() == suit).map(Card::number).collect();
            assert_eq!(ranks, (1..=14).collect::<Vec<_>>(), "{suit}");
        }
        for card in &DECK {
            assert!(card.scene.contains("character") && !card.scene.contains("dog"), "{}", card.id);
            assert!(!card.upright.is_empty() && !card.reversed.is_empty());
        }
    }
}
