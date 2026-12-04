// Curated common words. Keep obscure words and routine plurals in the guess list.
// Every entry must also occur in the bundled ENABLE dictionary (checked by tests).
export const answers:Record<4|5|6,readonly string[]>={
  4:`able acid acre aged also arch area army atom aunt auto away baby back bake
  bald ball band bank bark barn base bath bead beam bean bear beat beef bell belt
  bend best bike bird bite blue boat body boil bold bolt bomb bond bone book boot
  bore born boss both bowl bulk burn bush busy cage cake calm camp cape card care
  cart case cash cast cave chat chef chew chin chip city clap clay clip club coal
  coat code coil coin cold comb come cook cool cope copy cord core corn cost cozy
  crab crew crop crow cube cure curl cute dark dart data dawn deal dear debt deck
  deep deer deny desk dial dice diet dirt dish dive dock does doll dome done door
  down draw drip drop drum duck dull dusk dust duty each earn east easy echo edge
  else envy even ever evil exit face fact fade fail fair fake fall fame farm fast
  fate fear feed feel fern file fill film find fine fire firm fish fist five flag
  flat flea fled flew flip flow foam fold folk food fool foot fork form fort four
  free frog from fuel full fund gain game gate gave gaze gear gift girl give glad
  glow glue goal goat gold golf gone good grab gray grew grid grip grow gulf hair
  half hall hand hang hard harm hate have hawk head heal hear heat heel held help
  herb herd here hero hide high hike hill hint hire hold hole home hood hook hope
  horn host hour huge hunt hurt idea inch into iron item jail jazz join joke jump
  jury just keen keep kelp kick kind king kiss kite knee knew knit knot know lace
  lack lady laid lake lamb lamp land lane last late lawn lazy lead leaf lean leap
  left lend lens less life lift like lime line link lion list live load loaf loan
  lock logo lone long look loop lose loss lost loud love luck lung made mail main
  make male mall many mark mask mass mate maze meal mean meat meet melt menu mild
  mile milk mill mind mine mint miss mist mode mood moon more most moth move much
  mule must myth nail name navy near neat neck need nest news next nice nine nose
  note noun obey odds once only onto open oven over pace pack page paid pain pair
  pale palm park part pass past path peak pear peel peer pick pier pile pine pink
  pipe plan play plot plug plus poet pond pool poor pork port pose post pour pray
  prey pull pump pure push quit quiz race rack rage rail rain rake rank rare rate
  read real rear reef rely rent rest rice rich ride ring ripe rise risk road roam
  roar robe rock role roll roof room root rope rose rule rush rust safe sail sake
  sale salt same sand sang save scan seal seam seat seed seek seem seen self sell
  send sent shed ship shoe shop shot show shut sick side sign silk sing sink site
  size skin skip slam slap slim slip slow slug snap snow soap sock soda sofa soft
  soil sold sole some song soon sore sort soul soup sour spin spit spot star stay
  stem step stir stop such suit sure swan swim tail take tale talk tall tame tank
  tape task team tear tell tend tent term test text than that them then they thin
  this tide tidy tied tier tile till time tiny tire toad told tone took tool torn
  tour town trap tray tree trim trip true tube tune turn twin type ugly undo unit
  upon urge used user vain vary vast veil vein vent very vest view vine vote wage
  wait wake walk wall want warm warn wash wasp wave weak wear week well went were
  west what when whip whom wide wife wild will wind wine wing wipe wire wise wish
  with wolf wood wool word wore work worm worn wrap yard yarn year yell yoga your
  zero zone zoom`.split(/\s+/),
  5:`about above actor acute adapt admit adopt adore adult after again agent agile
  agree ahead alarm album alert algae alike alive allow alone along aloud alpha
  alter amaze amber ample angel anger angle angry ankle apart apple apply apron
  argue arise armor aroma array arrow aside asset attic audio audit avoid awake
  award aware awful bacon badge badly bagel baker basic basil basin batch beach
  beard beast begin being bench berry birth black blade blame bland blank blast
  blaze blend bless blind blink block bloom blown blues blunt blush board boast
  bonus boost booth bound brain brake brand brass brave bread break breed brick
  bride brief bring broad broke brook broom broth brown brush buddy build built
  bunch burst cabin cable camel canal candy canoe carry carve catch cause cease
  cedar chain chair chalk charm chart chase cheap cheat check cheek cheer chess
  chest chief child chill chirp choir chunk cider claim clamp class clean clear
  clerk click cliff climb cling cloak clock close cloth cloud clove clown coach
  coast cocoa coral couch could count court cover crack craft crane crash crate
  crawl crazy cream creek creep crisp cross crowd crown crude crush curly curve
  cycle daily dairy daisy dance dealt death debug decay decor delay delta demon
  dense depot depth diary digit dirty disco ditch dizzy dodge doing donor doubt
  dough draft drain drama drank dream dress dried drift drill drink drive drone
  drove drown dwarf eager early earth eight elbow elder elect elite empty enemy
  enjoy enter entry equal equip erase error erupt essay event every exact exist
  extra faint fairy faith false fancy fault feast fence ferry fetch fever fewer
  fiber field fiery fifth fifty fight final first flame flank flash flask fleet
  flesh flick fling float flock flood floor flour fluid flush flute focus force
  forge forth forty forum found frame frank fraud fresh fried front frost fruit
  fully funny fuzzy giant given glass glide globe gloom glory glove going goose
  grace grade grain grand grant grape graph grasp grass grave great greed green
  greet grief grill grind groan groom gross group grove grown guard guess guest
  guide guilt habit happy hardy harsh haste hatch haunt haven heard heart heavy
  hedge hello hence hobby honey honor horse hotel house human humid humor hurry
  ideal image imply index inner input irony issue ivory jelly jewel joint jolly
  judge juice juicy kayak kneel knife knock known label labor large laser latch
  later laugh layer learn lease least leave legal lemon level light lilac limit
  linen liver llama local lodge logic loose lotus lover lower loyal lucky lunar
  lunch lying magic major maker mango maple march marry marsh match maybe mayor
  medal media melon mercy merge merit merry metal meter micro might minor minus
  mixed model money month moral motor mount mouse mouth movie muddy music naive
  nasty naval nerve never newly niece night noble noise north notch novel nurse
  nylon ocean offer often olive onion onset opera orbit order organ other otter
  ought outer ounce owner oxide paint panel panic paper party pasta paste patch
  patio pause peace peach pearl pedal penny perch petal petty phase phone photo
  piano piece pilot pinch pitch pixel pizza place plain plane plank plant plate
  plead pluck point polar porch pound power press price pride prime print prior
  prize probe proud prove proxy prune pulse puppy purse queen query quest queue
  quick quiet quilt quite quota quote radar radio rainy raise rally ranch range
  rapid ratio reach react ready realm rebel refer reign relax relay renew repay
  reply reset rhyme rider ridge rifle right rigid rinse risky rival river roast
  robin robot rocky rogue rough round route royal rugby ruler rural rusty sadly
  salad salsa salty sandy satin sauce scale scare scarf scary scene scent scope
  score scout scrap screw scrub seize sense serve seven shade shady shaft shake
  shall shame shape share shark sharp shave shear sheep sheer sheet shelf shell
  shift shine shiny shirt shock shook shoot shore short shout shove shown shrug
  siege sight silly since skill skirt skull sleep slice slide slope small smart
  smash smell smile smoke snack snail snake sneak sniff snore snowy sober solar
  solid solve sonic sorry sound south space spare spark speak spear speed spell
  spend spice spicy spill spine spite split spoil spoke spoon sport spray squad
  stack staff stage stain stair stake stale stalk stall stamp stand stare stark
  start state steak steal steam steel steep steer stern stick stiff still sting
  stock stole stone stood stool store storm story stove strap straw stray strip
  stuck study stuff style sugar sunny super surge sushi swamp swear sweep sweet
  swept swift swing swirl table taken taste tasty teach teeth tempo tense tenth
  thank theft their theme there these thick thief thigh thing think third thorn
  those three threw throw thumb tiger tight timer tired title toast today token
  tooth topic torch total touch tough towel tower toxic trace track trade trail
  train trait trash treat trend trial tribe trick tried trout truck truly trunk
  trust truth tulip tutor twice twist uncle under undue union unite unity until
  upper upset urban usage usual utter vague valid value valve vapor vault venue
  verse video villa vinyl viola viral virus visit vivid vocal voice voter vowel
  wagon waist watch water weary weave wedge weigh weird whale wheat wheel where
  which while white whole whose widen width witch woman world worry worse worst
  worth would wound woven wreck wrist write wrong wrote yacht yeast yield young
  youth zebra zesty`.split(/\s+/),
  6:`absent absorb accent accept access across acting action active actual adjust
  admire advice advise affect afford afraid agency agenda almost always amount
  anchor animal annual answer anyone anyway appeal appear arcade archer arctic
  around arrive artist asleep aspect assert assign assist assume attach attack
  attend august author autumn avenue backup bakery ballet bamboo banana barely
  barrel basket battle beacon beauty became become before behalf behave behind
  belief belong beside better beyond bishop bitter blazer bottle bottom bounce
  branch brandy breeze bridge bright broken bronze browse bubble bucket budget
  buffer bullet bundle burden bureau burger butter button cactus camera campus
  cancel candle canvas carbon career carpet carrot castle casual caught center
  cereal chance change charge cheese cherry choice choose chosen church circle
  circus clause clever client clinic closed closet cloudy clumsy coffee collar
  colony column comedy commit common comply copper corner costly cotton county
  couple coupon course cousin covers create credit crispy critic cruise crunch
  custom damage danger daring deadly dealer debate decade decent decide decree
  defeat defend define degree demand denial dental depart depend deploy deputy
  derive desert design desire detail detect device devote differ dinner direct
  divide doctor domain donkey double dragon drawer dreamy driven driver during
  easily eating editor effect effort either eleven emerge empire employ enable
  ending energy engage engine enough ensure entire entity equity escape estate
  ethics evolve exceed except excite excuse expand expect expert export extend
  extent fabric facial factor failed fairly fallen family famous farmer faster
  father faucet fellow female fender fierce figure filter finger finish finite
  fiscal fitted flavor flight flower fluent fluffy flying follow forest forget
  formal format former fossil foster fourth freeze friend fringe frozen
  future galaxy garden garlic gather gender gentle ginger glance global gloomy
  golden govern gravel grease greedy ground growth guilty guitar hammer handle
  happen harbor hardly hassle hatred hazard headed health hearth heaven height
  helmet hidden hockey holder hollow honest hooked hoping horror humble hungry
  hunter hurdle ignore impact impose income indeed indoor inform injury insect
  inside insist intact intend intent invent invest invite island itself jacket
  jaguar jersey jigsaw jingle jockey jogger joyful jungle junior keeper kernel
  kettle kidney kitten knight ladder landed laptop latter launch lawyer leader
  league leaned legacy legend lender length lesson letter likely listen little
  lively living lizard loader lonely looked lovely lumber luxury magnet mainly
  makeup manage manner manual marble margin marine marked market marrow master
  matter meadow medium melody member memory mental mentor merely method middle
  mighty mirror misery mobile modern modest modify moment monkey mostly mother
  motion moving muffin muscle museum mutual myself narrow nation native nature
  nearby nearly neatly nectar needed needle nephew nickel nimble nobody noodle
  normal notice notion nozzle number object obtain occupy offend office onward
  opaque openly oppose option orange orchid origin output oxygen oyster palace
  parade parcel parent partly patent patrol pebble pencil people pepper period
  permit person phrase picked picnic pillow pirate planet player please pledge
  plenty pocket poetry poison police policy polite pollen portal poster potato
  powder praise prayer prefer pretty prince prison profit prompt proper public
  puddle punish purple pursue puzzle python quaint quarry quartz quirky
  rabbit racket radius raised random rarely rather rating reader really reason
  recall recent recipe record reduce reform refuse regard region regret reject
  relate relief relish remain remedy remind remote remove render rental repair
  repeat replay report rescue resist resort result retail retain retire return
  reveal review reward rhythm ribbon rising ritual rocket rolled rotary rotten
  rubber rugged ruined ruling runner runway rustic sacred saddle safari safely
  safety salary sample saving saying scarce scenic school scream screen script
  scroll search season second secret sector secure seldom select seller senior
  series settle severe shadow shield shiver should shower shrimp signal silent
  silver simple simply single sketch skiing sleeve slight slowly smooth soccer
  social socket softly solemn solved source speech sphere spider spiral splash
  sponge sports spread spring spruce square stable stairs stance staple starry
  static statue status steady stereo sticky stolen stored strain stream street
  stress strict strike string stripe strive strong struck studio sturdy submit
  sudden suffer summer summit sunset supply surely survey switch symbol
  syntax system tablet tackle talent target taught temple tenant tender tennis
  terror thanks theory thirty though thread thrive throne thrown ticket timber
  timely tissue tomato tongue toward travel treaty triple trophy tunnel turkey
  turtle twelve twenty typing unable unique united unless unlike unlock unpaid
  unpack update uphold upside urgent useful utmost vacuum valley valued vanish
  velvet vendor verbal verify versus vessel victim viewer violet virtue vision
  visual voyage waited waiter waking wander wanted warmth warned wealth weapon
  weekly weight wheels wholly wicked widely window winner winter wisdom wisely
  within wizard wonder wooden worker worthy writer yellow yogurt zipper zombie`.toLowerCase().split(/\s+/),
};
