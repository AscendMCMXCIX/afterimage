/*
  AFTERIMAGE genre knowledge base (original work, owned by the project; docs/RECOMMENDATIONS.md).

  Spotify no longer offers audio features, recommendations or related artists to new apps, and
  third-party tag data often carries non-commercial licences. So the engine reasons over this
  hand-written taxonomy instead: each genre's family, typical energy (1 calm … 5 intense), how
  vocal it tends to be (0 instrumental … 1 vocal), mood words and its neighbours. Every figure here
  is a labelled heuristic about a genre in general, never a claim about a particular recording.
*/

export type Family =
  | "electronic"
  | "bass"
  | "house"
  | "techno"
  | "trance"
  | "dnb"
  | "rock"
  | "metal"
  | "punk"
  | "pop"
  | "kpop"
  | "jpop"
  | "hiphop"
  | "rnb"
  | "jazz"
  | "classical"
  | "folk"
  | "country"
  | "latin"
  | "ambient"
  | "world"
  | "soundtrack";

export interface Genre {
  id: string;
  label: string;
  family: Family;
  energy: number;
  vocal: number;
  moods: string[];
  neighbours: string[];
  aliases?: string[];
}

// [id, label, family, energy, vocal, moods, neighbours, aliases]
type Row = [string, string, Family, number, number, string[], string[], string[]?];

const ROWS: Row[] = [
  // Bass music
  ["melodic bass", "Melodic bass", "bass", 4, 0.6, ["euphoric", "emotional", "uplifting"], ["melodic dubstep", "future bass", "color bass", "melodic house", "chillstep"], ["melodic bass music"]],
  ["melodic dubstep", "Melodic dubstep", "bass", 4, 0.7, ["emotional", "euphoric", "cinematic"], ["melodic bass", "dubstep", "future bass", "chillstep", "color bass"]],
  ["dubstep", "Dubstep", "bass", 5, 0.35, ["aggressive", "heavy", "dark"], ["riddim", "brostep", "melodic dubstep", "tearout", "trap edm"], ["dub step"]],
  ["brostep", "Brostep", "bass", 5, 0.3, ["aggressive", "heavy"], ["dubstep", "riddim", "tearout", "electro house"]],
  ["riddim", "Riddim", "bass", 5, 0.2, ["heavy", "dark", "hypnotic"], ["dubstep", "tearout", "brostep"]],
  ["tearout", "Tearout", "bass", 5, 0.2, ["aggressive", "heavy"], ["dubstep", "riddim", "brostep"]],
  ["color bass", "Color bass", "bass", 4, 0.4, ["playful", "euphoric"], ["melodic bass", "future bass", "dubstep"], ["colour bass"]],
  ["future bass", "Future bass", "bass", 4, 0.75, ["uplifting", "bright", "emotional"], ["melodic bass", "color bass", "kawaii future bass", "electropop", "melodic dubstep"]],
  ["kawaii future bass", "Kawaii future bass", "bass", 4, 0.6, ["playful", "bright"], ["future bass", "color bass", "j-core"]],
  ["chillstep", "Chillstep", "bass", 2, 0.5, ["calm", "emotional", "nocturnal"], ["melodic dubstep", "melodic bass", "chillwave", "ambient"]],
  ["trap edm", "EDM trap", "bass", 5, 0.35, ["aggressive", "party"], ["dubstep", "hybrid trap", "festival edm"], ["edm trap"]],
  ["hybrid trap", "Hybrid trap", "bass", 5, 0.4, ["aggressive", "cinematic"], ["trap edm", "dubstep", "melodic bass"]],
  ["wave", "Wave", "bass", 3, 0.3, ["nocturnal", "dark", "atmospheric"], ["future garage", "chillwave", "phonk"]],
  ["future garage", "Future garage", "bass", 3, 0.5, ["nocturnal", "melancholic", "atmospheric"], ["uk garage", "wave", "ambient", "chillstep"]],
  ["uk garage", "UK garage", "bass", 4, 0.7, ["groovy", "party"], ["2-step", "future garage", "speed garage", "house", "bassline"], ["ukg", "garage"]],
  ["2-step", "2-step", "bass", 4, 0.7, ["groovy"], ["uk garage", "future garage"], ["2 step", "two step"]],
  ["bassline", "Bassline", "bass", 4, 0.5, ["party", "groovy"], ["uk garage", "speed garage", "bass house"]],
  ["speed garage", "Speed garage", "bass", 4, 0.5, ["party"], ["uk garage", "bassline"]],
  ["phonk", "Phonk", "bass", 4, 0.4, ["dark", "aggressive", "nocturnal"], ["drift phonk", "trap", "wave", "memphis rap"]],
  ["drift phonk", "Drift phonk", "bass", 5, 0.3, ["aggressive", "dark"], ["phonk"]],

  // Drum and bass
  ["drum and bass", "Drum and bass", "dnb", 5, 0.5, ["energetic", "driving"], ["liquid drum and bass", "neurofunk", "jump up", "jungle", "dancefloor drum and bass"], ["dnb", "d&b", "drum & bass", "drum n bass"]],
  ["liquid drum and bass", "Liquid drum and bass", "dnb", 4, 0.65, ["uplifting", "emotional", "smooth"], ["drum and bass", "atmospheric drum and bass", "dancefloor drum and bass"], ["liquid dnb", "liquid funk", "liquid"]],
  ["neurofunk", "Neurofunk", "dnb", 5, 0.15, ["dark", "aggressive", "technical"], ["drum and bass", "jump up"], ["neuro"]],
  ["jump up", "Jump up", "dnb", 5, 0.3, ["party", "aggressive"], ["drum and bass", "neurofunk"], ["jump-up"]],
  ["jungle", "Jungle", "dnb", 5, 0.35, ["energetic", "raw"], ["drum and bass", "breakbeat", "footwork"]],
  ["atmospheric drum and bass", "Atmospheric drum and bass", "dnb", 3, 0.35, ["atmospheric", "calm", "nocturnal"], ["liquid drum and bass", "ambient"], ["atmospheric dnb", "intelligent dnb"]],
  ["dancefloor drum and bass", "Dancefloor drum and bass", "dnb", 5, 0.6, ["party", "energetic"], ["drum and bass", "liquid drum and bass", "jump up"], ["dancefloor dnb"]],
  ["breakbeat", "Breakbeat", "electronic", 4, 0.35, ["energetic", "raw"], ["jungle", "big beat", "breaks", "electro"], ["breaks"]],
  ["footwork", "Footwork", "electronic", 5, 0.3, ["energetic"], ["jungle", "juke"]],

  // House / techno / trance
  ["house", "House", "house", 4, 0.5, ["groovy", "party"], ["deep house", "tech house", "progressive house", "disco house", "uk garage"]],
  ["deep house", "Deep house", "house", 3, 0.5, ["groovy", "nocturnal", "smooth"], ["house", "melodic house", "organic house", "lo-fi house"]],
  ["tech house", "Tech house", "house", 4, 0.3, ["groovy", "driving"], ["house", "techno", "minimal"]],
  ["progressive house", "Progressive house", "house", 4, 0.55, ["uplifting", "euphoric"], ["house", "melodic house", "trance", "festival edm"]],
  ["melodic house", "Melodic house", "house", 3, 0.4, ["atmospheric", "emotional", "nocturnal"], ["melodic techno", "deep house", "progressive house", "organic house", "melodic bass"], ["melodic house & techno"]],
  ["organic house", "Organic house", "house", 3, 0.35, ["calm", "warm"], ["melodic house", "deep house", "downtempo"]],
  ["disco house", "Disco house", "house", 4, 0.6, ["party", "groovy", "bright"], ["house", "nu disco", "french house"]],
  ["french house", "French house", "house", 4, 0.5, ["party", "groovy"], ["disco house", "nu disco", "electro house"], ["filter house"]],
  ["nu disco", "Nu disco", "house", 4, 0.6, ["groovy", "bright"], ["disco house", "synth-pop", "french house", "disco"], ["nu-disco"]],
  ["bass house", "Bass house", "house", 5, 0.35, ["party", "aggressive"], ["tech house", "electro house", "bassline"]],
  ["electro house", "Electro house", "house", 5, 0.4, ["party", "aggressive"], ["festival edm", "big room", "bass house", "brostep"]],
  ["big room", "Big room", "house", 5, 0.35, ["party", "euphoric"], ["festival edm", "electro house"]],
  ["festival edm", "Festival EDM", "electronic", 5, 0.55, ["party", "euphoric"], ["big room", "progressive house", "trap edm", "electro house"], ["edm", "mainstage"]],
  ["lo-fi house", "Lo-fi house", "house", 3, 0.3, ["nostalgic", "warm"], ["deep house", "lo-fi"]],
  ["techno", "Techno", "techno", 4, 0.1, ["driving", "hypnotic", "dark"], ["minimal", "melodic techno", "hard techno", "tech house", "industrial techno"]],
  ["melodic techno", "Melodic techno", "techno", 4, 0.25, ["atmospheric", "hypnotic", "emotional"], ["techno", "melodic house", "progressive house"]],
  ["minimal", "Minimal techno", "techno", 3, 0.1, ["hypnotic"], ["techno", "tech house", "microhouse"], ["minimal techno"]],
  ["hard techno", "Hard techno", "techno", 5, 0.1, ["aggressive", "driving"], ["techno", "industrial techno", "hardstyle"]],
  ["industrial techno", "Industrial techno", "techno", 5, 0.1, ["dark", "aggressive"], ["techno", "hard techno", "ebm"]],
  ["trance", "Trance", "trance", 4, 0.45, ["euphoric", "uplifting"], ["progressive trance", "uplifting trance", "psytrance", "progressive house"]],
  ["uplifting trance", "Uplifting trance", "trance", 5, 0.45, ["euphoric", "uplifting", "emotional"], ["trance", "progressive trance"]],
  ["progressive trance", "Progressive trance", "trance", 4, 0.35, ["hypnotic", "uplifting"], ["trance", "progressive house", "melodic techno"]],
  ["psytrance", "Psytrance", "trance", 5, 0.1, ["hypnotic", "energetic"], ["trance", "goa trance"], ["psy", "psychedelic trance"]],
  ["hardstyle", "Hardstyle", "electronic", 5, 0.4, ["aggressive", "euphoric"], ["hard techno", "hardcore", "rawstyle"]],
  ["hardcore", "Hardcore (electronic)", "electronic", 5, 0.35, ["aggressive", "energetic"], ["hardstyle", "j-core"], ["happy hardcore", "gabber"]],
  ["j-core", "J-core", "electronic", 5, 0.5, ["playful", "energetic"], ["hardcore", "kawaii future bass", "denpa"]],

  // Broader electronic
  ["electronic", "Electronic", "electronic", 3, 0.45, ["varied"], ["electronica", "idm", "downtempo", "synthwave", "house"], ["electronica"]],
  ["idm", "IDM", "electronic", 3, 0.15, ["cerebral", "atmospheric"], ["electronic", "ambient", "glitch", "breakbeat"], ["intelligent dance music"]],
  ["glitch", "Glitch", "electronic", 3, 0.2, ["cerebral"], ["idm", "glitch hop"]],
  ["glitch hop", "Glitch hop", "electronic", 4, 0.3, ["groovy", "playful"], ["glitch", "breakbeat", "electro swing"]],
  ["electro swing", "Electro swing", "electronic", 4, 0.6, ["playful", "party"], ["glitch hop", "swing", "nu disco"]],
  ["downtempo", "Downtempo", "electronic", 2, 0.45, ["calm", "atmospheric", "nocturnal"], ["trip hop", "chillwave", "lo-fi", "organic house", "ambient"], ["chillout", "chill out"]],
  ["trip hop", "Trip hop", "electronic", 2, 0.6, ["melancholic", "nocturnal", "dark"], ["downtempo", "lo-fi", "neo soul"], ["trip-hop"]],
  ["chillwave", "Chillwave", "electronic", 2, 0.6, ["dreamy", "nostalgic", "warm"], ["synthwave", "dream pop", "downtempo", "vaporwave"]],
  ["synthwave", "Synthwave", "electronic", 3, 0.35, ["nostalgic", "nocturnal", "driving"], ["retrowave", "darksynth", "chillwave", "synth-pop"], ["retrowave", "outrun"]],
  ["darksynth", "Darksynth", "electronic", 5, 0.15, ["dark", "aggressive"], ["synthwave", "industrial"]],
  ["vaporwave", "Vaporwave", "electronic", 2, 0.3, ["nostalgic", "dreamy"], ["chillwave", "future funk", "lo-fi"]],
  ["future funk", "Future funk", "electronic", 4, 0.6, ["playful", "bright", "groovy"], ["vaporwave", "nu disco", "city pop"]],
  ["electropop", "Electropop", "pop", 4, 0.9, ["bright", "party"], ["synth-pop", "dance pop", "future bass", "indietronica"]],
  ["indietronica", "Indietronica", "electronic", 3, 0.7, ["dreamy", "bright"], ["electropop", "indie pop", "chillwave"]],
  ["ebm", "EBM", "electronic", 4, 0.6, ["dark", "driving"], ["industrial techno", "industrial", "darkwave"]],

  // Lo-fi and ambient
  ["lo-fi", "Lo-fi", "ambient", 2, 0.15, ["calm", "focus", "nostalgic", "warm"], ["lo-fi hip hop", "chillhop", "jazzhop", "downtempo", "lo-fi house"], ["lofi", "lo fi", "lo-fi beats"]],
  ["lo-fi hip hop", "Lo-fi hip hop", "ambient", 2, 0.15, ["calm", "focus", "nostalgic"], ["lo-fi", "chillhop", "jazzhop", "boom bap"], ["lofi hip hop", "lofi hiphop"]],
  ["chillhop", "Chillhop", "ambient", 2, 0.2, ["calm", "warm", "focus"], ["lo-fi", "lo-fi hip hop", "jazzhop", "nu jazz"]],
  ["jazzhop", "Jazzhop", "ambient", 2, 0.15, ["calm", "warm"], ["chillhop", "lo-fi hip hop", "nu jazz"], ["jazz hop", "jazzy hip hop"]],
  ["ambient", "Ambient", "ambient", 1, 0.1, ["calm", "atmospheric", "focus"], ["drone", "dark ambient", "neoclassical", "downtempo", "new age"]],
  ["dark ambient", "Dark ambient", "ambient", 1, 0.05, ["dark", "atmospheric"], ["ambient", "drone"]],
  ["drone", "Drone", "ambient", 1, 0.05, ["hypnotic", "atmospheric"], ["ambient", "dark ambient"]],
  ["new age", "New age", "ambient", 1, 0.2, ["calm"], ["ambient", "neoclassical"]],

  // Rock
  ["rock", "Rock", "rock", 4, 0.9, ["energetic"], ["alternative rock", "hard rock", "indie rock", "classic rock"]],
  ["alternative", "Alternative", "rock", 3, 0.9, ["varied"], ["alternative rock", "indie rock", "indie pop", "post-punk"], ["alt"]],
  ["alternative rock", "Alternative rock", "rock", 4, 0.9, ["energetic", "melancholic"], ["alternative", "indie rock", "grunge", "post-grunge", "rock"], ["alt rock", "alt-rock"]],
  ["indie rock", "Indie rock", "rock", 3, 0.9, ["bright", "nostalgic"], ["alternative rock", "indie pop", "post-punk", "garage rock"], ["indie"]],
  ["indie pop", "Indie pop", "pop", 3, 0.9, ["bright", "dreamy"], ["indie rock", "dream pop", "bedroom pop", "indietronica", "alternative"]],
  ["bedroom pop", "Bedroom pop", "pop", 2, 0.9, ["dreamy", "melancholic", "warm"], ["indie pop", "dream pop", "lo-fi"]],
  ["dream pop", "Dream pop", "rock", 2, 0.8, ["dreamy", "melancholic"], ["shoegaze", "indie pop", "chillwave", "bedroom pop"]],
  ["shoegaze", "Shoegaze", "rock", 3, 0.7, ["dreamy", "atmospheric"], ["dream pop", "post-rock", "noise pop", "blackgaze"]],
  ["post-rock", "Post-rock", "rock", 3, 0.15, ["cinematic", "atmospheric", "emotional"], ["shoegaze", "math rock", "ambient", "post-metal"], ["post rock"]],
  ["math rock", "Math rock", "rock", 4, 0.5, ["technical", "bright"], ["post-rock", "midwest emo", "progressive rock"]],
  ["midwest emo", "Midwest emo", "rock", 3, 0.9, ["melancholic", "nostalgic"], ["emo", "math rock", "indie rock"]],
  ["emo", "Emo", "rock", 4, 0.95, ["emotional", "melancholic"], ["pop punk", "midwest emo", "post-hardcore", "alternative rock"]],
  ["post-punk", "Post-punk", "rock", 3, 0.85, ["dark", "driving"], ["darkwave", "indie rock", "new wave", "alternative"], ["post punk"]],
  ["new wave", "New wave", "rock", 3, 0.9, ["nostalgic", "bright"], ["synth-pop", "post-punk"]],
  ["darkwave", "Darkwave", "rock", 3, 0.8, ["dark", "nocturnal"], ["post-punk", "ebm", "synth-pop", "coldwave"]],
  ["grunge", "Grunge", "rock", 4, 0.9, ["raw", "melancholic"], ["alternative rock", "post-grunge", "hard rock"]],
  ["post-grunge", "Post-grunge", "rock", 4, 0.95, ["energetic"], ["grunge", "alternative rock", "hard rock"]],
  ["hard rock", "Hard rock", "rock", 5, 0.95, ["energetic", "raw"], ["rock", "heavy metal", "classic rock", "post-grunge"]],
  ["classic rock", "Classic rock", "rock", 4, 0.95, ["nostalgic", "energetic"], ["rock", "hard rock", "blues rock"]],
  ["blues rock", "Blues rock", "rock", 4, 0.9, ["raw", "warm"], ["classic rock", "blues"]],
  ["garage rock", "Garage rock", "rock", 4, 0.9, ["raw", "energetic"], ["indie rock", "punk"]],
  ["progressive rock", "Progressive rock", "rock", 3, 0.8, ["technical", "cinematic"], ["math rock", "progressive metal", "classic rock"], ["prog rock", "prog"]],
  ["noise pop", "Noise pop", "rock", 3, 0.8, ["raw", "dreamy"], ["shoegaze", "indie rock"]],

  // Punk
  ["punk", "Punk", "punk", 5, 0.95, ["raw", "aggressive"], ["pop punk", "hardcore punk", "garage rock", "skate punk"]],
  ["pop punk", "Pop punk", "punk", 5, 0.95, ["bright", "energetic", "nostalgic"], ["emo", "punk", "easycore", "skate punk"], ["pop-punk"]],
  ["skate punk", "Skate punk", "punk", 5, 0.95, ["energetic"], ["punk", "pop punk", "melodic hardcore"]],
  ["hardcore punk", "Hardcore punk", "punk", 5, 0.9, ["aggressive", "raw"], ["punk", "metalcore", "melodic hardcore"]],
  ["easycore", "Easycore", "punk", 5, 0.95, ["bright", "energetic"], ["pop punk", "metalcore"]],

  // Metal
  ["metal", "Metal", "metal", 5, 0.85, ["heavy", "aggressive"], ["heavy metal", "metalcore", "thrash metal", "alternative metal"]],
  ["heavy metal", "Heavy metal", "metal", 5, 0.95, ["heavy", "energetic"], ["metal", "hard rock", "thrash metal", "power metal"]],
  ["metalcore", "Metalcore", "metal", 5, 0.9, ["heavy", "aggressive", "emotional"], ["melodic metalcore", "post-hardcore", "deathcore", "djent", "easycore"]],
  ["melodic metalcore", "Melodic metalcore", "metal", 5, 0.95, ["emotional", "heavy", "uplifting"], ["metalcore", "post-hardcore", "electronicore"]],
  ["electronicore", "Electronicore", "metal", 5, 0.9, ["heavy", "party"], ["metalcore", "melodic metalcore", "trancecore"], ["trancecore"]],
  ["post-hardcore", "Post-hardcore", "metal", 5, 0.95, ["emotional", "aggressive"], ["metalcore", "emo", "melodic hardcore", "alternative rock"], ["post hardcore"]],
  ["melodic hardcore", "Melodic hardcore", "punk", 5, 0.9, ["emotional", "aggressive"], ["post-hardcore", "hardcore punk", "metalcore"]],
  ["deathcore", "Deathcore", "metal", 5, 0.85, ["heavy", "dark", "aggressive"], ["metalcore", "death metal", "slam"]],
  ["djent", "Djent", "metal", 5, 0.7, ["technical", "heavy"], ["progressive metal", "metalcore"]],
  ["progressive metal", "Progressive metal", "metal", 4, 0.7, ["technical", "cinematic"], ["djent", "progressive rock", "post-metal"], ["prog metal"]],
  ["post-metal", "Post-metal", "metal", 4, 0.4, ["atmospheric", "heavy"], ["post-rock", "sludge metal", "blackgaze"]],
  ["alternative metal", "Alternative metal", "metal", 5, 0.95, ["heavy", "energetic"], ["nu metal", "metal", "post-grunge"], ["alt metal"]],
  ["nu metal", "Nu metal", "metal", 5, 0.95, ["aggressive", "heavy"], ["alternative metal", "rap metal"], ["nu-metal"]],
  ["thrash metal", "Thrash metal", "metal", 5, 0.9, ["aggressive", "energetic"], ["heavy metal", "death metal"], ["thrash"]],
  ["death metal", "Death metal", "metal", 5, 0.85, ["heavy", "dark"], ["deathcore", "thrash metal", "black metal"]],
  ["black metal", "Black metal", "metal", 5, 0.75, ["dark", "atmospheric"], ["death metal", "blackgaze"]],
  ["blackgaze", "Blackgaze", "metal", 4, 0.6, ["atmospheric", "emotional"], ["black metal", "shoegaze", "post-metal"]],
  ["power metal", "Power metal", "metal", 5, 0.95, ["uplifting", "cinematic"], ["heavy metal", "symphonic metal"]],
  ["symphonic metal", "Symphonic metal", "metal", 4, 0.9, ["cinematic"], ["power metal", "gothic metal"]],
  ["sludge metal", "Sludge metal", "metal", 4, 0.7, ["heavy", "dark"], ["post-metal", "doom metal"]],
  ["doom metal", "Doom metal", "metal", 3, 0.7, ["heavy", "dark", "melancholic"], ["sludge metal", "stoner rock"]],

  // Pop
  ["pop", "Pop", "pop", 4, 1, ["bright"], ["dance pop", "electropop", "synth-pop", "indie pop", "teen pop"]],
  ["dance pop", "Dance pop", "pop", 4, 1, ["party", "bright"], ["pop", "electropop", "k-pop", "house"]],
  ["synth-pop", "Synth-pop", "pop", 3, 0.95, ["nostalgic", "bright"], ["new wave", "electropop", "synthwave", "darkwave"], ["synthpop", "synth pop"]],
  ["teen pop", "Teen pop", "pop", 4, 1, ["bright"], ["pop", "dance pop"]],
  ["hyperpop", "Hyperpop", "pop", 5, 0.95, ["playful", "aggressive"], ["electropop", "digicore", "glitchcore"]],
  ["singer-songwriter", "Singer-songwriter", "folk", 2, 1, ["warm", "melancholic"], ["indie folk", "folk", "acoustic pop"]],
  ["acoustic pop", "Acoustic pop", "pop", 2, 1, ["warm", "calm"], ["singer-songwriter", "indie folk", "pop"], ["acoustic"]],
  ["city pop", "City pop", "jpop", 3, 0.95, ["nostalgic", "bright", "groovy"], ["j-pop", "future funk", "funk"]],

  // K-pop and J-pop
  ["k-pop", "K-pop", "kpop", 4, 1, ["bright", "party"], ["k-pop girl group", "k-pop boy group", "dance pop", "k-r&b", "j-pop"], ["kpop", "korean pop"]],
  ["k-pop girl group", "K-pop (girl group)", "kpop", 4, 1, ["bright", "party"], ["k-pop", "dance pop"]],
  ["k-pop boy group", "K-pop (boy group)", "kpop", 4, 1, ["energetic", "party"], ["k-pop", "dance pop", "k-rap"]],
  ["k-r&b", "K-R&B", "kpop", 2, 1, ["smooth", "nocturnal"], ["k-pop", "r&b", "k-indie"], ["korean r&b"]],
  ["k-indie", "K-indie", "kpop", 2, 0.95, ["dreamy", "warm"], ["k-r&b", "indie pop"], ["korean indie"]],
  ["k-rap", "K-rap", "kpop", 4, 1, ["energetic"], ["k-pop boy group", "hip hop"], ["korean hip hop"]],
  ["j-pop", "J-pop", "jpop", 4, 1, ["bright"], ["j-rock", "anime", "city pop", "k-pop"], ["jpop"]],
  ["j-rock", "J-rock", "jpop", 4, 0.95, ["energetic"], ["j-pop", "anime", "alternative rock"], ["jrock"]],
  ["anime", "Anime", "jpop", 4, 0.95, ["energetic", "cinematic"], ["j-pop", "j-rock", "vocaloid"], ["anisong"]],
  ["vocaloid", "Vocaloid", "jpop", 4, 0.9, ["playful", "energetic"], ["anime", "j-core", "denpa"]],
  ["denpa", "Denpa", "jpop", 4, 0.9, ["playful"], ["vocaloid", "j-core"]],

  // Hip hop and R&B
  ["hip hop", "Hip hop", "hiphop", 4, 1, ["confident", "groovy"], ["rap", "trap", "boom bap", "conscious hip hop"], ["hip-hop", "hiphop"]],
  ["rap", "Rap", "hiphop", 4, 1, ["confident"], ["hip hop", "trap"]],
  ["trap", "Trap", "hiphop", 4, 1, ["dark", "confident"], ["hip hop", "drill", "phonk", "rage"]],
  ["drill", "Drill", "hiphop", 4, 1, ["dark", "aggressive"], ["trap", "uk drill"]],
  ["uk drill", "UK drill", "hiphop", 4, 1, ["dark", "aggressive"], ["drill", "grime"]],
  ["grime", "Grime", "hiphop", 5, 1, ["aggressive", "raw"], ["uk drill", "uk garage", "dubstep"]],
  ["rage", "Rage", "hiphop", 5, 0.95, ["aggressive", "party"], ["trap", "hyperpop"]],
  ["boom bap", "Boom bap", "hiphop", 3, 1, ["nostalgic", "raw"], ["hip hop", "conscious hip hop", "lo-fi hip hop", "jazz rap"]],
  ["jazz rap", "Jazz rap", "hiphop", 3, 1, ["warm", "smooth"], ["boom bap", "jazzhop", "neo soul"]],
  ["conscious hip hop", "Conscious hip hop", "hiphop", 3, 1, ["reflective"], ["boom bap", "hip hop", "jazz rap"]],
  ["memphis rap", "Memphis rap", "hiphop", 4, 1, ["dark", "raw"], ["phonk", "trap"]],
  ["r&b", "R&B", "rnb", 3, 1, ["smooth", "romantic", "nocturnal"], ["neo soul", "alternative r&b", "soul", "k-r&b"], ["rnb", "r and b"]],
  ["alternative r&b", "Alternative R&B", "rnb", 2, 1, ["nocturnal", "melancholic", "dreamy"], ["r&b", "neo soul", "trip hop"], ["alt r&b"]],
  ["neo soul", "Neo soul", "rnb", 2, 1, ["warm", "smooth"], ["r&b", "soul", "jazz rap", "nu jazz"], ["neo-soul"]],
  ["soul", "Soul", "rnb", 3, 1, ["warm", "romantic"], ["neo soul", "funk", "r&b", "motown"]],
  ["funk", "Funk", "rnb", 4, 0.8, ["groovy", "party"], ["soul", "disco", "nu disco", "city pop"]],
  ["disco", "Disco", "rnb", 4, 0.9, ["party", "groovy", "bright"], ["funk", "nu disco", "disco house"]],
  ["gospel", "Gospel", "rnb", 3, 1, ["uplifting"], ["soul"]],

  // Jazz and classical
  ["jazz", "Jazz", "jazz", 3, 0.4, ["warm", "smooth"], ["bebop", "cool jazz", "nu jazz", "jazz fusion", "vocal jazz"]],
  ["nu jazz", "Nu jazz", "jazz", 3, 0.4, ["groovy", "warm"], ["jazz", "chillhop", "neo soul", "broken beat"]],
  ["jazz fusion", "Jazz fusion", "jazz", 4, 0.2, ["technical", "groovy"], ["jazz", "progressive rock", "funk"], ["fusion"]],
  ["bebop", "Bebop", "jazz", 4, 0.2, ["energetic"], ["jazz", "hard bop"]],
  ["cool jazz", "Cool jazz", "jazz", 2, 0.2, ["smooth", "calm", "nocturnal"], ["jazz", "bossa nova"]],
  ["vocal jazz", "Vocal jazz", "jazz", 2, 1, ["romantic", "warm"], ["jazz", "swing"]],
  ["swing", "Swing", "jazz", 4, 0.7, ["playful", "party"], ["vocal jazz", "electro swing"]],
  ["blues", "Blues", "jazz", 3, 0.9, ["melancholic", "raw"], ["blues rock", "soul"]],
  ["classical", "Classical", "classical", 2, 0.1, ["calm", "cinematic", "focus"], ["neoclassical", "baroque", "romantic era", "film score"]],
  ["neoclassical", "Neoclassical", "classical", 1, 0.05, ["calm", "melancholic", "focus"], ["classical", "ambient", "film score"], ["modern classical", "contemporary classical"]],
  ["baroque", "Baroque", "classical", 2, 0.1, ["focus"], ["classical"]],
  ["romantic era", "Romantic-era classical", "classical", 2, 0.1, ["romantic", "cinematic"], ["classical"]],
  ["opera", "Opera", "classical", 3, 1, ["cinematic"], ["classical"]],

  // Soundtrack
  ["film score", "Film score", "soundtrack", 2, 0.05, ["cinematic", "emotional"], ["neoclassical", "epic", "video game music", "classical"], ["soundtrack", "score", "ost"]],
  ["epic", "Epic / trailer music", "soundtrack", 4, 0.2, ["cinematic", "uplifting"], ["film score", "symphonic metal"], ["trailer music"]],
  ["video game music", "Video game music", "soundtrack", 3, 0.1, ["cinematic", "playful"], ["film score", "chiptune"], ["vgm", "game soundtrack"]],
  ["chiptune", "Chiptune", "electronic", 4, 0.1, ["playful", "nostalgic"], ["video game music", "j-core"], ["8-bit", "8bit"]],

  // Folk, country
  ["folk", "Folk", "folk", 2, 0.95, ["warm", "nostalgic"], ["indie folk", "singer-songwriter", "americana"]],
  ["indie folk", "Indie folk", "folk", 2, 0.95, ["warm", "melancholic", "dreamy"], ["folk", "singer-songwriter", "indie pop", "chamber pop"]],
  ["chamber pop", "Chamber pop", "pop", 2, 0.9, ["cinematic", "warm"], ["indie folk", "baroque pop"]],
  ["americana", "Americana", "country", 3, 0.95, ["warm", "nostalgic"], ["folk", "country", "alt-country"]],
  ["country", "Country", "country", 3, 1, ["warm", "nostalgic"], ["americana", "country pop", "bluegrass"]],
  ["country pop", "Country pop", "country", 3, 1, ["bright"], ["country", "pop"]],
  ["bluegrass", "Bluegrass", "country", 4, 0.7, ["energetic", "warm"], ["country", "folk"]],
  ["alt-country", "Alt-country", "country", 3, 0.95, ["melancholic"], ["americana", "indie folk"]],

  // Latin and world
  ["latin", "Latin", "latin", 4, 1, ["party", "warm"], ["reggaeton", "latin pop", "salsa", "bachata"]],
  ["reggaeton", "Reggaeton", "latin", 4, 1, ["party"], ["latin", "latin trap", "dembow", "dancehall"]],
  ["latin pop", "Latin pop", "latin", 4, 1, ["bright", "romantic"], ["latin", "pop", "reggaeton"]],
  ["latin trap", "Latin trap", "latin", 4, 1, ["dark"], ["reggaeton", "trap"]],
  ["salsa", "Salsa", "latin", 4, 0.9, ["party", "warm"], ["latin", "cumbia"]],
  ["bachata", "Bachata", "latin", 3, 1, ["romantic"], ["latin", "latin pop"]],
  ["cumbia", "Cumbia", "latin", 4, 0.8, ["party", "warm"], ["salsa", "latin"]],
  ["bossa nova", "Bossa nova", "latin", 2, 0.8, ["calm", "warm", "romantic"], ["cool jazz", "mpb"]],
  ["mpb", "MPB", "latin", 3, 0.95, ["warm"], ["bossa nova"], ["musica popular brasileira"]],
  ["dembow", "Dembow", "latin", 5, 1, ["party"], ["reggaeton"]],
  ["afrobeats", "Afrobeats", "world", 4, 1, ["party", "warm", "groovy"], ["amapiano", "dancehall", "afro house"], ["afrobeat", "afropop"]],
  ["amapiano", "Amapiano", "world", 3, 0.6, ["groovy", "warm"], ["afrobeats", "afro house", "deep house"]],
  ["afro house", "Afro house", "house", 4, 0.5, ["groovy", "warm"], ["amapiano", "organic house", "afrobeats"]],
  ["dancehall", "Dancehall", "world", 4, 1, ["party"], ["reggae", "afrobeats", "reggaeton"]],
  ["reggae", "Reggae", "world", 3, 0.95, ["warm", "calm"], ["dancehall", "dub", "ska"]],
  ["dub", "Dub", "world", 2, 0.2, ["hypnotic", "calm"], ["reggae", "dubstep"]],
  ["ska", "Ska", "world", 4, 0.9, ["bright", "party"], ["reggae", "punk"]],
  ["bollywood", "Bollywood", "world", 4, 1, ["bright", "romantic"], ["indian pop", "filmi"], ["filmi"]],
  ["indian pop", "Indian pop", "world", 3, 1, ["bright"], ["bollywood"]],
  ["c-pop", "C-pop", "pop", 3, 1, ["bright", "romantic"], ["mandopop", "k-pop"], ["mandopop", "cantopop"]],
];

export const GENRES: Genre[] = ROWS.map(([id, label, family, energy, vocal, moods, neighbours, aliases]) => ({ id, label, family, energy, vocal, moods, neighbours, aliases }));

const BY_ID = new Map<string, Genre>(GENRES.map((g) => [g.id, g]));
const BY_ALIAS = new Map<string, Genre>();
for (const g of GENRES) {
  BY_ALIAS.set(g.id, g);
  BY_ALIAS.set(g.label.toLowerCase(), g);
  for (const a of g.aliases ?? []) BY_ALIAS.set(a, g);
}

export function normaliseGenreLabel(label: string): string {
  return label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Resolves a free-form genre label (from a provider or a user) to a known genre, if any. */
export function findGenre(label: string): Genre | undefined {
  const key = normaliseGenreLabel(label);
  const direct = BY_ALIAS.get(key);
  if (direct) return direct;
  // "uk melodic dubstep", "canadian electronic", "modern alternative rock": try trailing words.
  const words = key.split(" ");
  for (let i = 1; i < words.length; i++) {
    const tail = words.slice(i).join(" ");
    const g = BY_ALIAS.get(tail);
    if (g) return g;
  }
  return undefined;
}

export function genreById(id: string): Genre | undefined {
  return BY_ID.get(id);
}

/**
 * Genres to widen into, closest first: each genre's own neighbours, then genres that name it as a
 * neighbour (often its sub-genres: "rock" ← "indie rock"), then neighbours of neighbours. A broad
 * umbrella genre may have few artists tagged with it directly, while its sub-genres have many.
 */
export function widenGenres(ids: string[], limit = 10): string[] {
  const start = new Set(ids);
  const out: string[] = [];
  const push = (g: string) => {
    if (!start.has(g) && !out.includes(g) && BY_ID.has(g)) out.push(g);
  };
  for (const id of ids) genreById(id)?.neighbours.forEach(push);
  for (const g of GENRES) if (g.neighbours.some((n) => start.has(n))) push(g.id);
  for (const id of [...out]) genreById(id)?.neighbours.forEach(push);
  return out.slice(0, limit);
}

const FAMILY_NEIGHBOURS: Record<Family, Family[]> = {
  electronic: ["bass", "house", "techno", "trance", "dnb", "ambient"],
  bass: ["electronic", "dnb", "house", "trance"],
  house: ["electronic", "techno", "bass"],
  techno: ["house", "electronic", "trance"],
  trance: ["electronic", "techno", "house", "bass"],
  dnb: ["bass", "electronic"],
  rock: ["punk", "metal", "pop", "folk"],
  metal: ["rock", "punk"],
  punk: ["rock", "metal"],
  pop: ["kpop", "jpop", "rock", "rnb", "electronic"],
  kpop: ["pop", "jpop", "rnb", "hiphop"],
  jpop: ["kpop", "pop", "rock"],
  hiphop: ["rnb", "kpop"],
  rnb: ["hiphop", "pop", "jazz"],
  jazz: ["rnb", "classical", "ambient"],
  classical: ["soundtrack", "ambient", "jazz"],
  folk: ["country", "rock", "pop"],
  country: ["folk", "rock"],
  latin: ["world", "pop"],
  ambient: ["electronic", "classical", "jazz"],
  world: ["latin", "rnb", "pop"],
  soundtrack: ["classical", "ambient"],
};

/** Similarity of two known genres, 0..1 (a heuristic over the taxonomy). */
export function genrePairSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const ga = BY_ID.get(a);
  const gb = BY_ID.get(b);
  if (!ga || !gb) return 0;
  if (ga.neighbours.includes(b) || gb.neighbours.includes(a)) return 0.75;
  // Two steps through neighbours.
  const twoStep = ga.neighbours.some((n) => BY_ID.get(n)?.neighbours.includes(b)) || gb.neighbours.some((n) => BY_ID.get(n)?.neighbours.includes(a));
  if (ga.family === gb.family) return twoStep ? 0.55 : 0.45;
  if (twoStep) return 0.35;
  if (FAMILY_NEIGHBOURS[ga.family].includes(gb.family)) return 0.15;
  return 0;
}

/** Normalises provider genre strings to known genre ids; unknown labels are dropped. */
export function toGenreIds(labels: string[]): string[] {
  const out = new Set<string>();
  for (const l of labels) {
    const g = findGenre(l);
    if (g) out.add(g.id);
  }
  return [...out];
}

/** Similarity between a track's genres and a weighted genre profile, 0..1. */
export function profileSimilarity(trackGenres: string[], profile: Record<string, number>): number {
  const entries = Object.entries(profile);
  if (trackGenres.length === 0 || entries.length === 0) return 0;
  let total = 0;
  for (const [pg, w] of entries) {
    let best = 0;
    for (const tg of trackGenres) best = Math.max(best, genrePairSimilarity(tg, pg));
    total += w * best;
  }
  const weightSum = entries.reduce((s, [, w]) => s + w, 0) || 1;
  const coverage = total / weightSum;
  // A track matching the profile's strongest genre exactly should score highly even if the profile is broad.
  let peak = 0;
  for (const tg of trackGenres) for (const [pg, w] of entries) peak = Math.max(peak, genrePairSimilarity(tg, pg) * Math.min(1, 0.6 + w));
  return Math.min(1, Math.max(coverage, peak * 0.9));
}

export function genreEnergy(genres: string[]): number | null {
  const known = genres.map((g) => BY_ID.get(g)).filter((g): g is Genre => !!g);
  if (known.length === 0) return null;
  return known.reduce((s, g) => s + g.energy, 0) / known.length;
}

export function genreVocal(genres: string[]): number | null {
  const known = genres.map((g) => BY_ID.get(g)).filter((g): g is Genre => !!g);
  if (known.length === 0) return null;
  return known.reduce((s, g) => s + g.vocal, 0) / known.length;
}
